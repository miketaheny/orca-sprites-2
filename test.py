"""Offline regressions. Execute exactly the embedded supervisor against a private home."""

import json
import os
import re
import signal
import shlex
import subprocess
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import ModuleType
from unittest.mock import patch


def extract_runtime_source(path="src/runtime.ts"):
    text = Path(path).read_text(encoding="utf-8")
    match = re.search(
        r"export\s+const\s+runtime\s*=\s*String\.raw`([\s\S]*?)`;\s*$", text
    )
    if not match:
        raise AssertionError("Could not extract embedded Python runtime from src/runtime.ts")
    return match.group(1)


source = extract_runtime_source()
rt = ModuleType("runtime")
exec(source, rt.__dict__)

KEY_A = "a" * 32
KEY_B = "b" * 32
KEY_C = "c" * 32

project = dict(
    workspace="one", org="example", id="sprite-one", name="sandbox", aliases=["dev-box"]
)
metadata = dict(
    organization="example",
    id="sprite-one",
    name="sandbox",
    status="warm",
    backend="sprites_2",
    url_settings={"auth": "sprite"},
    config={},
    services={},
)


def wait_until(predicate, timeout=10.0, interval=0.05):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        last = predicate()
        if last:
            return last
        time.sleep(interval)
    return last


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        rt.root = self.home / ".config" / "sprites-two"
        rt.root.mkdir(mode=0o700, parents=True)
        rt.env = dict(rt.env, HOME=str(self.home), CURL_HOME=str(rt.root))
        rt.fly = str(self.home / "fly")
        Path(rt.fly).write_text(
            """#!/bin/sh
set -eu
if [ "$1" = version ]; then echo 'flyctl v0.5.35 test'; exit; fi
case "$2" in
 api) cat "$HOME/info";;
 exec)
   test "$3" = --org && test "$4" = example && test "$5" = --sprite && test "$6" = sandbox || exit 1
   test "$7" = --no-port-forward && test "$8" = --no-stdin || exit 1
   shift 9
   exec "$@";;
 *) exit 1;;
esac
""",
            encoding="utf-8",
        )
        Path(rt.fly).chmod(0o700)
        (self.home / "info").write_text(json.dumps(metadata), encoding="utf-8")
        (self.home / ".sprites-two").mkdir()
        (self.home / ".sprites-two/id").write_text(project["id"], encoding="utf-8")
        subprocess.check_call(["git", "init", "-q", self.home / "project"])
        self.cfg = dict(fly=rt.fly, projects=[project])
        rt.save(rt.root / "config.json", self.cfg)
        (rt.root / "config.json").chmod(0o600)

    def invoke(self, action="local", rev="", workspace="one"):
        args = dict(workspace=workspace, action=action, revision=rev)
        out = subprocess.check_output(
            [
                sys.executable,
                "-IB",
                "-c",
                "import sys,json;exec(json.loads(sys.stdin.readline()))",
            ],
            input=json.dumps(source) + "\n" + json.dumps(args) + "\n",
            text=True,
            env={"HOME": str(self.home), "PATH": "/usr/bin:/bin"},
            timeout=10,
        )
        return json.loads(out)

    def test_detached_race_and_lease_cleanup(self):
        rev = self.invoke()["revision"]
        with ThreadPoolExecutor(2) as pool:
            responses = list(pool.map(lambda _: self.invoke("check", rev), range(2)))
        self.assertEqual(sum(bool(x.get("accepted")) for x in responses), 1)
        rows = wait_until(
            lambda: (
                r if (r := self.invoke()["rows"]) and r[0]["state"] != "running" else None
            )
        )
        self.assertIsNotNone(rows)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["state"], "success")
        self.assertIn("ended", rows[0])
        self.assertEqual(len(rows[0]["key"]), 32)
        self.assertFalse((rt.root / rows[0]["key"]).exists())
        self.assertFalse((rt.root / ("pid-" + rows[0]["key"])).exists())
        err = self.invoke("check", rev)
        self.assertEqual(err["error"], "revision_mismatch")

    def test_silence_then_lost_observer(self):
        row = dict(key=KEY_A, state="running", at=1, kind="review", **project)
        rt.save(rt.root / f"op-{KEY_A}.json", row)
        with (rt.root / KEY_A).open("a", encoding="utf-8") as fp:
            self.assertFalse(rt.locked(fp))
            self.assertEqual(self.invoke()["rows"][0]["state"], "running")
        view = self.invoke()
        self.assertEqual(view["rows"][0]["state"], "unknown")
        self.assertIn(f"recover-{KEY_A}", view["options"])
        self.assertTrue(self.invoke("check", view["revision"])["error"])
        folder = self.home / f".sprites-two/{KEY_A}"
        folder.mkdir()
        (folder / "result").write_text("failed", encoding="utf-8")
        self.assertTrue(self.invoke(f"recover-{KEY_A}", view["revision"])["accepted"])
        rows = wait_until(
            lambda: (
                r if (r := self.invoke()["rows"]) and r[0]["state"] != "running" else None
            )
        )
        self.assertIsNotNone(rows)
        self.assertEqual(rows[0]["state"], "failed")

    def test_scope_and_privacy(self):
        for change in [
            dict(id="sprite-other"),
            dict(organization="different"),
            dict(backend="sprites_1"),
            dict(url_settings={"auth": "public"}),
            dict(services={"preview": {"exposure": "public"}}),
        ]:
            (self.home / "info").write_text(
                json.dumps(dict(metadata, **change)), encoding="utf-8"
            )
            self.assertEqual(self.invoke("observe")["state"], "unknown")
        self.assertRaises(ValueError, rt.select, self.cfg, "missing", [])
        self.assertRaises(
            ValueError, rt.select, dict(projects=[project, project]), "one", []
        )
        self.assertEqual(self.invoke()["state"], "unknown")

    def test_clients_macos_linux_paths_etime_flags_and_owned_pids(self):
        ps_lines = (
            b" 101 15:01 ssh /usr/bin/ssh -fNL 8080:127.0.0.1:80 dev-box\n"
            b" 102 02:00 ssh ssh unrelated\n"
            b" 103 01-00:05:10 fly /Users/me/My Tools/fly sprites console dev-box\n"
            b" 104 00:10 Python /opt/homebrew/bin/python3 /opt/homebrew/bin/sshuttle -r dev-box 10.0.0.0/8\n"
            b" 105 00:20 flyctl /usr/local/bin/flyctl sprites exec --no-port-forward --sprite dev-box -- ls /tmp/proxy/app\n"
            b" 106 bad-etime ssh ssh dev-box\n"
            b" 107 20:00 fly /usr/local/bin/fly sprites exec --no-port-forward --sprite sandbox -- sh -c sleep\n"
        )
        with (
            patch.object(rt.sys, "platform", "darwin"),
            patch.object(rt, "run", return_value=ps_lines) as mock_run,
        ):
            hints = rt.clients(project, owned_pids={107})
            cmd = mock_run.call_args[0][0]
            self.assertEqual(cmd, ["ps", "-axww", "-o", "pid=,etime=,ucomm=,args="])
            joined = " | ".join(hints)
            self.assertIn("Possible shared client ≥15 min · check owner", joined)
            self.assertIn("Other SSH/Fly client · owner unknown", joined)
            self.assertIn("Possible port forward", joined)
            self.assertNotIn("dev-box", joined)

        # Verify Linux uses comm= instead of ucomm=
        with (
            patch.object(rt.sys, "platform", "linux"),
            patch.object(rt, "run", return_value=b"") as mock_run,
        ):
            rt.clients(project)
            self.assertEqual(
                mock_run.call_args[0][0],
                ["ps", "-axww", "-o", "pid=,etime=,comm=,args="],
            )

        # Verify owned PID exclusion suppresses false shared client warning
        only_owned = b" 4242 25:00 fly /opt/homebrew/bin/fly sprites exec --no-port-forward --sprite sandbox -- sh -c work\n"
        with patch.object(rt, "run", return_value=only_owned):
            self.assertEqual(rt.clients(project, owned_pids={4242}), [])
            self.assertIn(
                "Possible shared client ≥15 min · check owner",
                rt.clients(project, owned_pids=set()),
            )

        # Verify arbitrary /tmp/proxy path + --no-port-forward do NOT trigger port forward
        no_fwd = b" 201 01:00 fly /opt/homebrew/bin/fly sprites exec --no-port-forward --sprite dev-box -- cat /tmp/proxy/config\n"
        with patch.object(rt, "run", return_value=no_fwd):
            self.assertEqual(rt.clients(project), ["Possible SSH/Fly client"])

        # Verify bundled SSH flags (-W, -J), --port-forward, and fly/flyctl proxy DO trigger port forward
        for line in [
            b" 301 00:30 ssh ssh -W host:22 dev-box\n",
            b" 302 00:30 ssh ssh -J bastion dev-box\n",
            b" 303 00:30 fly fly sprites console --port-forward --sprite dev-box\n",
            b" 304 00:30 flyctl /Users/me/My Tools/flyctl sprites proxy 8080 --sprite dev-box\n",
            b" 305 00:30 fly /usr/local/bin/fly proxy 8080:80 -a dev-box\n",
        ]:
            with patch.object(rt, "run", return_value=line):
                self.assertIn("Possible port forward", rt.clients(project), line)

        # Verify python -m sshuttle and argv[0] basename detection
        py_mod = b" 401 00:10 python3.12 /usr/bin/python3.12 -m sshuttle -r dev-box 10.0.0.0/8\n"
        with patch.object(rt, "run", return_value=py_mod):
            self.assertIn("Possible SSH/Fly client", rt.clients(project))

    def test_long_command_path_on_macos(self):
        def ps(args):
            self.assertIn("-axww", args)
            if "ucomm" in args[-1]:
                return b" 501 16:00 flyctl /tools/versions/flyctl sprites exec --sprite sandbox"
            return b" 501 16:00 /tools/vers /tools/versions/flyctl sprites exec --sprite sandbox"

        with patch.object(rt.sys, "platform", "darwin"), patch.object(rt, "run", side_effect=ps):
            hints = rt.clients(project)
            self.assertEqual(hints, ["Possible shared client ≥15 min · check owner"])

    def test_old_fly_prerelease_and_directory(self):
        with patch.object(rt, "run", return_value=b"flyctl v0.5.33 test"):
            self.assertRaises(ValueError, rt.binary, rt.fly)
        with patch.object(rt, "run", return_value=b"flyctl v0.5.34-rc1 test"):
            self.assertRaises(ValueError, rt.binary, rt.fly)
        with patch.object(rt, "run", return_value=b"flyctl v0.5.35-rc1 test"):
            self.assertEqual(rt.binary(rt.fly), rt.fly)
        with patch.object(rt, "run", return_value=b"fly v0.5.34+build9"):
            self.assertEqual(rt.binary(rt.fly), rt.fly)
        # Directory path must be rejected even if executable
        d = self.home / "fly-dir"
        d.mkdir(mode=0o755)
        self.assertRaises(ValueError, rt.binary, str(d))

    def test_usage_empty_partial_and_rate(self):
        def fake_partial(cmd):
            if "api" in cmd:
                return json.dumps(
                    dict(metadata, services={"preview": {"exposure": "authenticated"}})
                )
            self.assertIn("usage", cmd)
            return json.dumps(dict(usage=[dict(cpu_time_sec=60)], partial=True))

        with patch.object(rt, "run", side_effect=fake_partial):
            result = rt.observe(dict(project, cpuUsdPerSecond=0.01))
            self.assertIn("1 named", result["hints"][0])
            self.assertIn("USD 0.60000", result["hints"][1])
            self.assertIn("partial", result["hints"][1])

        # Empty usage list should display 0.00 CPU s and NOT partial when omitted
        with patch.object(rt, "run", return_value=json.dumps(dict(usage=[]))):
            hint = rt.usage(project)
            self.assertEqual(hint, "Fly · last 24h · 0.00 CPU s · cost unknown")

        # Omitted partial defaults to complete (not partial)
        with patch.object(
            rt, "run", return_value=json.dumps(dict(usage=[dict(cpu_time_sec=12.5)]))
        ):
            hint = rt.usage(project)
            self.assertEqual(hint, "Fly · last 24h · 12.50 CPU s · cost unknown")

        # Non-bool partial is treated conservatively as partial
        with patch.object(
            rt,
            "run",
            return_value=json.dumps(dict(usage=[], partial="unexpected")),
        ):
            self.assertIn("· partial", rt.usage(project))

        # Bool / negative / NaN cpuUsdPerSecond rejected
        for bad in (True, False, -0.01, float("nan"), float("inf"), "0.01"):
            with patch.object(rt, "run", return_value=json.dumps(dict(usage=[]))):
                self.assertRaises(
                    ValueError, rt.usage, dict(project, cpuUsdPerSecond=bad)
                )

    def test_checkpoint_fork_ambiguity_and_preflight_failed(self):
        meta_cp = dict(metadata, current_checkpoint_id="v1")
        for kind in ["checkpoint", "fork"]:
            row = dict(kind=kind, key=KEY_A)
            with (
                patch.object(rt, "info", return_value=meta_cp),
                patch.object(rt, "run", side_effect=OSError),
            ):
                rt.supervise(
                    dict(
                        project,
                        base=dict(
                            name=project["name"],
                            id=project["id"],
                            marker="clean",
                            checkpoint="v1",
                            approvedClean=True,
                        ),
                        destination="new",
                    ),
                    row,
                    rt.root / "test",
                    False,
                )
            self.assertEqual(row["state"], "unknown")
            self.assertRaises(ValueError, rt.launch, project, kind, [row], None)

        # Pre-flight base metadata mismatch before fork records failed (not unknown)
        row_pre = dict(kind="fork", key=KEY_B)
        with patch.object(
            rt, "info", return_value=dict(metadata, current_checkpoint_id="v99")
        ):
            rt.supervise(
                dict(
                    project,
                    base=dict(
                        name=project["name"],
                        id=project["id"],
                        marker="clean",
                        checkpoint="v1",
                        approvedClean=True,
                    ),
                    destination="new",
                ),
                row_pre,
                rt.root / "test-pre",
                False,
            )
        self.assertEqual(row_pre["state"], "failed")

        # Pre-submission info() failure records failed for new op, stays unknown for probe
        row_new = dict(kind="check", key=KEY_B)
        with patch.object(rt, "info", side_effect=ValueError("bad")):
            rt.supervise(project, row_new, rt.root / "test-new", False)
        self.assertEqual(row_new["state"], "failed")

        row_probe = dict(kind="check", key=KEY_C)
        with patch.object(rt, "info", side_effect=ValueError("bad")):
            rt.supervise(project, row_probe, rt.root / "test-probe", True)
        self.assertEqual(row_probe["state"], "unknown")

    def test_exit_43_target_mismatch_and_build_task_precheck(self):
        def run_guest(_p, script, data=None):
            return subprocess.run(
                ["sh", "-c", script],
                input=data,
                env=dict(rt.env, HOME=str(self.home)),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            ).returncode

        # Wrong ~/.sprites-two/id returns exit 43 -> failed (not unknown)
        (self.home / ".sprites-two/id").write_text("wrong-id", encoding="utf-8")
        with patch.object(rt, "execute", side_effect=run_guest):
            self.assertEqual(rt.job(project, dict(key=KEY_A, kind="check")), "failed")
            # Recovery MUST stay fail-closed (raises -> unknown) on exit 43!
            self.assertRaises(ValueError, rt.recover, project, dict(key=KEY_A))

        # Restore ID; build job without TASK.md exits 43 before creating job dir
        (self.home / ".sprites-two/id").write_text(project["id"], encoding="utf-8")
        with patch.object(rt, "execute", side_effect=run_guest):
            self.assertEqual(rt.job(project, dict(key=KEY_B, kind="build")), "failed")
        self.assertFalse((self.home / ".sprites-two" / KEY_B).exists())

    def test_git_transfer_and_guards(self):
        local = self.home / "local"
        subprocess.check_call(["git", "init", "-q", local])

        def git(*args):
            return (
                subprocess.check_output(
                    [
                        "git",
                        "-c",
                        "user.name=Test",
                        "-c",
                        "user.email=test@example.invalid",
                        *args,
                    ],
                    cwd=local,
                    env=rt.env,
                )
                .decode("utf-8")
                .strip()
            )

        def commit(value):
            (local / "item").write_text(value, encoding="utf-8")
            git("add", "item")
            git("commit", "-qm", "example")
            return git("rev-parse", "HEAD")

        base = commit("one")
        git("push", "-q", str(self.home / "project"), "HEAD:refs/heads/base")
        tip = commit("two")
        (local / "item").write_text("unsaved", encoding="utf-8")
        p = dict(project, bundle=dict(repo=str(local), base=base, tip=tip))

        def guest(_p, script, data):
            return subprocess.run(
                ["sh", "-c", script],
                input=data,
                env=dict(rt.env, HOME=str(self.home)),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            ).returncode

        with patch.object(rt, "execute", side_effect=guest):
            self.assertEqual(rt.transfer(p), "success")
            # Re-sending when refs/sprites/<tip> already exists returns failed (exit 43), not unknown
            self.assertEqual(rt.transfer(p), "failed")

        self.assertEqual(
            git(
                "-C",
                str(self.home / "project"),
                "show",
                "refs/sprites/" + tip + ":item",
            ),
            "two",
        )
        # Bundle size limit enforced before read_bytes
        with patch.object(rt, "MAX_BUNDLE_BYTES", 1):
            self.assertRaises(ValueError, rt.bundle, p)

        # base == tip rejected
        self.assertRaises(
            ValueError, rt.bundle, dict(project, bundle=dict(repo=str(local), base=tip, tip=tip))
        )
        # Missing repo dir rejected
        self.assertRaises(
            ValueError,
            rt.bundle,
            dict(project, bundle=dict(repo=str(self.home / "nope"), base=base, tip=tip)),
        )
        # Moving HEAD invalidates bundle synchronously before launch
        commit("three")
        self.assertRaises(ValueError, rt.bundle, p)

        # Pre-flight validation before launch creates zero op-*.json records
        self.cfg["projects"] = [p]
        rt.save(rt.root / "config.json", self.cfg)
        rev = self.invoke()["revision"]
        err = self.invoke("transfer", rev)
        self.assertEqual(err["error"], "bundle_invalid")
        self.assertEqual(list(rt.root.glob("op-*.json")), [])

        # Merge commit in range rejected
        git("checkout", "-q", "-b", "side", base)
        (local / "side.txt").write_text("side-change", encoding="utf-8")
        git("add", "side.txt")
        git("commit", "-qm", "side commit")
        git("checkout", "-q", "-")
        git("merge", "--no-ff", "-qm", "merge side", "side")
        merge_tip = git("rev-parse", "HEAD")
        self.assertRaises(
            ValueError,
            rt.bundle,
            dict(project, bundle=dict(repo=str(local), base=base, tip=merge_tip)),
        )

        # Alternates path starting with '#' or '"' rejected
        orig_run = rt.run

        def fake_alt_run(args, timeout=15):
            if "--git-path" in args:
                return b"#comment-path\n"
            return orig_run(args, timeout=timeout)

        # Reset HEAD to a linear tip for alternates test
        git("checkout", "-q", tip)
        with patch.object(rt, "run", side_effect=fake_alt_run):
            self.assertRaises(ValueError, rt.bundle, p)

    def test_fork_preflight_blocks_before_launch(self):
        unapproved = dict(
            workspace="one",
            org="example",
            destination="child",
            base=dict(
                id=project["id"],
                name=project["name"],
                marker="clean",
                checkpoint="v1",
                approvedClean=False,
            ),
        )
        rt.save(rt.root / "config.json", dict(fly=rt.fly, projects=[unapproved]))
        (rt.root / "config.json").chmod(0o600)
        rev = self.invoke()["revision"]
        err = self.invoke("fork", rev)
        self.assertEqual(err["error"], "preflight_failed")
        self.assertEqual(list(rt.root.glob("op-*.json")), [])

        unapproved["base"]["approvedClean"] = True
        rt.save(rt.root / "config.json", dict(fly=rt.fly, projects=[unapproved]))
        # Stub metadata lacks the pinned checkpoint. No fork was submitted.
        for attempt in (1, 2):
            view = self.invoke()
            self.assertTrue(self.invoke("fork", view["revision"])["accepted"])
            self.assertTrue(wait_until(lambda: len([
                r for r in self.invoke()["rows"] if r["state"] == "failed"
            ]) == attempt))

        # Never infer pre-submission from a manually reconciled failure.
        path = next(rt.root.glob("op-*.json"))
        prior = json.loads(path.read_text(encoding="utf-8"))
        prior.pop("beforeSubmission")
        rt.save(path, prior)
        self.assertEqual(self.invoke("fork", self.invoke()["revision"])["error"], "fork_exists")

    def test_serialized_monotonic_seen_cache(self):
        cache = rt.root / ("seen-" + rt.digest([project["org"], project["id"]]))
        now_ms = int(time.time() * 1000)
        # Seed a newer cache entry and verify an older observe does NOT overwrite it
        rt.save(cache, dict(state="warm", at=now_ms + 60000, hints=["newer"]))
        with patch.object(
            rt, "observe", return_value=dict(state="cold", at=now_ms, hints=["older"])
        ):
            res = rt.main(dict(workspace="one", action="observe"))
        self.assertEqual(res["state"], "warm")
        self.assertIn("newer", res["hints"])

        # Seed a running entry from 20 minutes ago and verify >=15 min hint appears
        rt.save(
            cache,
            dict(state="running", at=now_ms - 1200000, since=now_ms - 1200000, hints=[]),
        )
        with patch.object(
            rt, "observe", return_value=dict(state="running", at=now_ms, hints=[])
        ):
            res = rt.main(dict(workspace="one", action="observe"))
        self.assertTrue(any("≥15 min apart" in h for h in res["hints"]))

    def test_fork_link_origin_guards_and_clean_base_script(self):
        base = dict(
            id=project["id"],
            name=project["name"],
            marker="clean",
            checkpoint="v1",
            approvedClean=True,
        )
        p = dict(project, base=base, destination="child", tailscale=False)
        row = dict(project, destination="child", kind="fork", key=KEY_A)
        reply = json.dumps(
            dict(sprite_name="child", sprite=dict(id="sprite-two"), checkpoint="v1")
        )
        base_meta = dict(metadata, config=None, current_checkpoint_id="cp:v1")
        child_meta_ok = dict(
            metadata,
            id="sprite-two",
            name="child",
            fork_origin=dict(checkpoint_id="cp:v1", source_compute_ref="example/sandbox"),
        )

        def info_seq(target_p):
            return base_meta if target_p["id"] == project["id"] else child_meta_ok

        with (
            patch.object(rt, "info", side_effect=info_seq),
            patch.object(rt, "run", return_value=reply),
            patch.object(rt, "execute", return_value=1),
        ):
            rt.supervise(p, row, rt.root / "record", False)
            self.assertEqual(row["state"], "unknown")
            self.assertEqual(row["child"], "sprite-two")
            self.assertNotIn("linked", row)

        # Also works when fork_origin is null
        child_meta_null = dict(metadata, id="sprite-two", name="child", fork_origin=None)
        with (
            patch.object(
                rt,
                "info",
                side_effect=lambda tp: base_meta if tp["id"] == project["id"] else child_meta_null,
            ),
            patch.object(rt, "run", return_value=reply),
            patch.object(rt, "execute", return_value=0),
        ):
            rt.supervise(p, row, rt.root / "record", False)
            self.assertEqual(row["state"], "success")
            linked = rt.select(dict(projects=[p]), "one", [row])
            self.assertEqual(linked["id"], "sprite-two")
            self.assertNotIn("base", linked)
            # Linked child's own history includes its fork record
            own = rt.own_records(linked, [row])
            self.assertEqual(len(own), 1)
            self.assertEqual(own[0]["child"], "sprite-two")

        # Verify generated clean-base script rejects dangling symlinks and checks tailscale before mutating guest
        captured = {}

        def capture_exec(_child, script):
            captured["script"] = script
            return 0

        with (
            patch.object(rt, "info", side_effect=info_seq),
            patch.object(rt, "run", return_value=reply),
            patch.object(rt, "execute", side_effect=capture_exec),
        ):
            rt.provision(dict(p, tailscale=True), dict(row), rt.root / "rec-ts")
        script = captured["script"]
        self.assertLess(script.index("tailscale set --hostname="), script.index("mkdir .sprites-two"))

        # Never inspect real host Tailscale state. Exercise the guards alone so
        # a missing guest tool cannot mask a false pass.
        ts = self.home / "tailscale"
        script = script.replace("/var/lib/tailscale", shlex.quote(str(ts)))
        guards = script.split("git --version")[0]
        guest = self.home / "guest"
        guest.mkdir()
        (guest / ".clean-base").write_text("clean\n", encoding="utf-8")

        def check_clean():
            return subprocess.run(
                ["sh", "-c", guards], env={"HOME": str(guest), "PATH": "/usr/bin:/bin"}
            ).returncode

        self.assertEqual(check_clean(), 0)
        for path in [guest / ".ssh", guest / ".codex", ts / "tailscaled.state"]:
            path.parent.mkdir(exist_ok=True)
            with self.subTest(path=path.name):
                path.touch()
                self.assertNotEqual(check_clean(), 0)
            path.unlink()
            path.symlink_to("missing")
            self.assertNotEqual(check_clean(), 0)
            path.unlink()
        ts.rmdir()
        ts.symlink_to(guest)
        self.assertNotEqual(check_clean(), 0)
        ts.unlink()

        # Execute generated script with failing tailscale -> must fail BEFORE creating .sprites-two or project!
        guest_ts = self.home / "guest-ts-fail"
        guest_ts.mkdir()
        bin_dir = guest_ts / "bin"
        bin_dir.mkdir()
        (guest_ts / ".clean-base").write_text("clean\n", encoding="utf-8")
        for tool, body in [
            ("codex", "#!/bin/sh\necho codex 1.0\n"),
            ("tailscale", "#!/bin/sh\nexit 1\n"),
        ]:
            fp = bin_dir / tool
            fp.write_text(body, encoding="utf-8")
            fp.chmod(0o700)
        rc = subprocess.run(
            ["sh", "-c", script],
            env={"HOME": str(guest_ts), "PATH": f"{bin_dir}:/usr/bin:/bin"},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        ).returncode
        self.assertNotEqual(rc, 0)
        self.assertFalse((guest_ts / ".sprites-two").exists())
        self.assertFalse((guest_ts / "project").exists())

    def test_shared_base_isolation_and_scoped_revision(self):
        base = dict(
            id="sprite-base",
            name="clean-base",
            marker="clean-v1",
            checkpoint="v1",
            approvedClean=True,
        )
        ws_a = dict(workspace="ws-a", org="example", base=base, destination="app-a")
        ws_b = dict(workspace="ws-b", org="example", base=base, destination="app-b")
        rt.save(rt.root / "config.json", dict(fly=rt.fly, projects=[ws_a, ws_b]))
        (rt.root / "config.json").chmod(0o600)

        rev_b_before = self.invoke(workspace="ws-b")["revision"]
        # Add an unknown fork record for ws-a
        row_a = dict(
            key=KEY_A,
            kind="fork",
            state="unknown",
            workspace="ws-a",
            org="example",
            name="clean-base",
            id="sprite-base",
            destination="app-a",
            at=10,
        )
        rt.save(rt.root / f"op-{KEY_A}.json", row_a)

        view_a = self.invoke(workspace="ws-a")
        view_b = self.invoke(workspace="ws-b")
        self.assertEqual(len(view_a["rows"]), 1)
        self.assertEqual(view_a["options"], [])
        self.assertEqual(view_b["rows"], [])
        self.assertEqual(view_b["options"], ["fork"])
        self.assertEqual(view_b["revision"], rev_b_before)

    def test_select_strict_validation(self):
        base_ok = dict(id="sprite-base", name="clean-base", checkpoint="v1", marker="m1", approvedClean=True)
        # base: null rejected
        self.assertRaises(
            ValueError,
            rt.select,
            dict(projects=[dict(workspace="w1", org="example", base=None, destination="app")]),
            "w1",
            [],
        )
        # destination == base.name rejected
        self.assertRaises(
            ValueError,
            rt.select,
            dict(projects=[dict(workspace="w1", org="example", base=base_ok, destination="clean-base")]),
            "w1",
            [],
        )
        # Duplicate (org, id) across workspaces rejected
        self.assertRaises(
            ValueError,
            rt.select,
            dict(
                projects=[
                    dict(workspace="w1", org="example", id="s1", name="a"),
                    dict(workspace="w2", org="example", id="s1", name="b"),
                ]
            ),
            "w1",
            [],
        )
        # Duplicate (org, name) across workspaces rejected
        self.assertRaises(
            ValueError,
            rt.select,
            dict(
                projects=[
                    dict(workspace="w1", org="example", id="s1", name="same"),
                    dict(workspace="w2", org="example", id="s2", name="same"),
                ]
            ),
            "w1",
            [],
        )
        # Duplicate (org, destination) across workspaces rejected
        self.assertRaises(
            ValueError,
            rt.select,
            dict(
                projects=[
                    dict(workspace="w1", org="example", base=base_ok, destination="dup"),
                    dict(workspace="w2", org="example", base=base_ok, destination="dup"),
                ]
            ),
            "w1",
            [],
        )
        # Invalid aliases rejected
        for bad_aliases in (None, "dev-box", [""], ["  "], [123]):
            self.assertRaises(
                ValueError,
                rt.select,
                dict(projects=[dict(project, aliases=bad_aliases)]),
                "one",
                [],
            )
        # Non-bool tailscale rejected
        for bad_ts in ("true", 1, None):
            self.assertRaises(
                ValueError,
                rt.select,
                dict(projects=[dict(project, tailscale=bad_ts)]),
                "one",
                [],
            )

    def test_journal_key_validation_and_malformed_bundle_degrades(self):
        # Malformed bundle degrades to a hint and does NOT crash local/observe
        bad_proj = dict(project, bundle=dict(repo="/tmp/repo", base="not-a-sha", tip="bad"))
        rt.save(rt.root / "config.json", dict(fly=rt.fly, projects=[bad_proj]))
        (rt.root / "config.json").chmod(0o600)
        view = self.invoke("local")
        self.assertNotIn("error", view)
        self.assertNotIn("transfer", view["options"])
        self.assertTrue(any("Transfer configuration invalid" in h for h in view["hints"]))

        # Invalid journal key or filename mismatch rejected
        rt.save(rt.root / "op-bad.json", dict(key="../escape", state="running", at=1, kind="check"))
        self.assertRaises(ValueError, rt.records)
        (rt.root / "op-bad.json").unlink()
        rt.save(rt.root / f"op-{KEY_A}.json", dict(key=KEY_B, state="success", at=1, kind="check"))
        self.assertRaises(ValueError, rt.records)

    def test_overlap_and_checkpoint(self):
        active = [dict(kind="review", state="running")]
        for kind in ("review", "build", "checkpoint", "transfer"):
            self.assertRaises(ValueError, rt.launch, project, kind, active, None)
        with patch.object(rt.os, "fork", return_value=1):
            rt.launch(project, "check", active, None)
        self.assertEqual(rt.records()[0]["state"], "unknown")

    def test_sigterm_terminates_child_and_records_unknown(self):
        # Stub fly that writes its PID and sleeps long enough to receive SIGTERM
        child_pid_file = self.home / "stub-child.pid"
        Path(rt.fly).write_text(
            f"""#!/bin/sh
set -eu
if [ "$1" = version ]; then echo 'flyctl v0.5.35 test'; exit; fi
case "$2" in
 api) cat "$HOME/info";;
 exec)
   trap '' TERM
   echo $$ > "{child_pid_file}"
   exec sleep 7;;
 *) exit 1;;
esac
""",
            encoding="utf-8",
        )
        Path(rt.fly).chmod(0o700)
        rev = self.invoke()["revision"]
        self.assertTrue(self.invoke("check", rev)["accepted"])
        # Wait for supervisor pid file and child pid file
        sup_pid = wait_until(
            lambda: (
                int(p.read_text(encoding="utf-8").splitlines()[0])
                if (files := list(rt.root.glob("pid-*")))
                and (p := files[0]).exists()
                and child_pid_file.exists()
                and p.read_text(encoding="utf-8").splitlines()
                else None
            ),
            timeout=10.0,
        )
        self.assertIsNotNone(sup_pid)
        child_pid = int(child_pid_file.read_text(encoding="utf-8").strip())
        os.kill(sup_pid, signal.SIGTERM)

        rows = wait_until(
            lambda: (
                r if (r := self.invoke()["rows"]) and r[0]["state"] != "running" else None
            ),
            timeout=10.0,
        )
        self.assertIsNotNone(rows)
        self.assertEqual(rows[0]["state"], "unknown")
        # Confirm child process exited
        exited = wait_until(
            lambda: not _pid_alive(child_pid),
            timeout=5.0,
        )
        self.assertTrue(exited)

    def test_save_cleans_temp_file_on_error(self):
        before = set(rt.root.iterdir())
        with patch.object(rt.os, "replace", side_effect=OSError("boom")):
            self.assertRaises(OSError, rt.save, rt.root / "fail.json", {"a": 1})
        self.assertEqual(set(rt.root.iterdir()), before)

    def test_safe_env_allowlist_and_guest_text_hidden(self):
        with patch.dict(
            os.environ,
            {
                "HTTPS_PROXY": "http://proxy.local:8080",
                "FLY_CONFIG_DIR": "/tmp/flycfg",
                "FLY_API_TOKEN": "super-secret-token",
                "OPENAI_API_KEY": "sk-secret",
            },
            clear=False,
        ):
            built = rt.build_env()
            self.assertEqual(built["HTTPS_PROXY"], "http://proxy.local:8080")
            self.assertEqual(built["FLY_CONFIG_DIR"], "/tmp/flycfg")
            self.assertNotIn("FLY_API_TOKEN", built)
            self.assertNotIn("OPENAI_API_KEY", built)

        with patch.object(rt, "execute", return_value=27):
            self.assertRaises(ValueError, rt.recover, project, dict(key=KEY_A))
        (self.home / "info").write_text(
            json.dumps(dict(metadata, status="private-sentinel")), encoding="utf-8"
        )
        self.assertNotIn("private-sentinel", json.dumps(self.invoke("observe")))

    def test_explicit_binary(self):
        self.assertEqual(rt.binary(rt.fly), rt.fly)
        self.assertRaises(ValueError, rt.binary, "./fly")


def _pid_alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


if __name__ == "__main__":
    unittest.main()
