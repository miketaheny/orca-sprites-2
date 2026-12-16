"""Offline regressions. Execute exactly the embedded supervisor against a private home."""

import json
import subprocess
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

source = Path("src/runtime.ts").read_text().split(chr(96))[1]
rt = ModuleType("runtime")
exec(source, rt.__dict__)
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


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        rt.root = self.home / ".config" / "sprites-two"
        rt.root.mkdir(mode=0o700, parents=True)
        rt.fly = str(self.home / "fly")
        Path(rt.fly).write_text("""#!/bin/sh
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
""")
        Path(rt.fly).chmod(0o700)
        (self.home / "info").write_text(json.dumps(metadata))
        (self.home / ".sprites-two").mkdir()
        (self.home / ".sprites-two/id").write_text(project["id"])
        subprocess.check_call(["git", "init", "-q", self.home / "project"])
        self.cfg = dict(fly=rt.fly, projects=[project])
        rt.save(rt.root / "config.json", self.cfg)
        (rt.root / "config.json").chmod(0o600)

    def invoke(self, action="local", rev=""):
        args = dict(workspace="one", action=action, revision=rev)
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
            timeout=5,
        )
        return json.loads(out)

    def test_detached_race(self):
        rev = self.invoke()["revision"]
        with ThreadPoolExecutor(2) as pool:
            responses = list(pool.map(lambda _: self.invoke("check", rev), range(2)))
        self.assertEqual(sum(bool(x.get("accepted")) for x in responses), 1)
        for _ in range(40):
            rows = self.invoke()["rows"]
            if rows[0]["state"] != "running":
                break
            time.sleep(0.05)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["state"], "success")
        self.assertTrue(self.invoke("check", rev)["error"])

    def test_silence_then_lost_observer(self):
        row = dict(key="abc", state="running", at=1, kind="review", **project)
        rt.save(rt.root / "op-abc.json", row)
        with (rt.root / "abc").open("a") as fp:
            self.assertFalse(rt.locked(fp))
            self.assertEqual(self.invoke()["rows"][0]["state"], "running")
        view = self.invoke()
        self.assertEqual(view["rows"][0]["state"], "unknown")
        self.assertIn("recover-abc", view["options"])
        self.assertTrue(self.invoke("check", view["revision"])["error"])
        folder = self.home / ".sprites-two/abc"
        folder.mkdir()
        (folder / "result").write_text("failed")
        self.assertTrue(self.invoke("recover-abc", view["revision"])["accepted"])
        for _ in range(40):
            rows = self.invoke()["rows"]
            if rows[0]["state"] != "running":
                break
            time.sleep(0.05)
        self.assertEqual(rows[0]["state"], "failed")

    def test_scope_and_privacy(self):
        for change in [
            dict(id="sprite-other"),
            dict(organization="different"),
            dict(backend="sprites_1"),
            dict(url_settings={"auth": "public"}),
            dict(services={"preview": {"exposure": "public"}}),
        ]:
            (self.home / "info").write_text(json.dumps(dict(metadata, **change)))
            self.assertEqual(self.invoke("observe")["state"], "unknown")
        self.assertRaises(ValueError, rt.select, self.cfg, "missing", [])
        self.assertRaises(
            ValueError, rt.select, dict(projects=[project, project]), "one", []
        )
        self.assertEqual(self.invoke()["state"], "unknown")

    def test_clients(self):
        lines = b"15:01 ssh ssh -L1234:host:80 dev-box\n02:00 ssh ssh unrelated\n"
        with patch.object(rt, "run", return_value=lines):
            hints = " ".join(rt.clients(project))
            self.assertIn("15 min", hints)
            self.assertIn("unknown", hints)
            self.assertIn("forward", hints)
            self.assertNotIn("dev-box", hints)

    def test_long_command_path_on_macos(self):
        def ps(args):
            self.assertIn("-axww", args)
            if "ucomm" in args[-1]:
                return b"16:00 flyctl /tools/versions/flyctl sprites exec --sprite sandbox"
            return b"16:00 /tools/vers /tools/versions/flyctl sprites exec --sprite sandbox"

        with patch.object(rt.sys, "platform", "darwin"), patch.object(rt, "run", side_effect=ps):
            hints = rt.clients(project)
            self.assertEqual(hints, ["Possible shared client ≥15 min · check owner"])

    def test_old_fly(self):
        with patch.object(rt, "run", return_value=b"flyctl v0.5.33 test"):
            self.assertRaises(ValueError, rt.binary, rt.fly)

    def test_usage_and_preview(self):
        def fake(cmd):
            if "api" in cmd:
                return json.dumps(
                    dict(metadata, services={"preview": {"exposure": "authenticated"}})
                )
            self.assertIn("usage", cmd)
            return json.dumps(dict(usage=[dict(cpu_time_sec=60)], partial=True))

        with patch.object(rt, "run", side_effect=fake):
            result = rt.observe(dict(project, cpuUsdPerSecond=0.01))
            self.assertIn("1 named", result["hints"][0])
            self.assertIn("USD 0.60000", result["hints"][1])
            self.assertIn("partial", result["hints"][1])

    def test_checkpoint_fork_ambiguity(self):
        for kind in ["checkpoint", "fork"]:
            row = dict(kind=kind, key="op")
            with (
                patch.object(rt, "info", return_value=metadata),
                patch.object(rt, "run", side_effect=OSError),
            ):
                rt.supervise(
                    dict(
                        project,
                        base=dict(marker="clean", checkpoint="v1", approvedClean=True),
                        destination="new",
                    ),
                    row,
                    rt.root / "test",
                    False,
                )
            self.assertEqual(row["state"], "unknown")
            self.assertRaises(ValueError, rt.launch, project, kind, [row], None)

    def test_git_transfer(self):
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
                .decode()
                .strip()
            )

        def commit(value):
            (local / "item").write_text(value)
            git("add", "item")
            git("commit", "-qm", "example")
            return git("rev-parse", "HEAD")

        base = commit("one")
        git("push", "-q", str(self.home / "project"), "HEAD:refs/heads/base")
        tip = commit("two")
        (local / "item").write_text("unsaved")
        p = dict(project, bundle=dict(repo=str(local), base=base, tip=tip))

        def guest(p, script, data):
            return subprocess.run(
                ["sh", "-c", script],
                input=data,
                env=dict(rt.env, HOME=str(self.home)),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            ).returncode

        with patch.object(rt, "execute", side_effect=guest):
            rt.transfer(p)
        self.assertEqual(
            git(
                "-C",
                str(self.home / "project"),
                "show",
                "refs/sprites/" + tip + ":item",
            ),
            "two",
        )
        commit("three")
        self.assertRaises(ValueError, rt.bundle, p)

    def test_fork_link_and_failure(self):
        base = dict(
            id=project["id"],
            name=project["name"],
            marker="clean",
            checkpoint="v1",
            approvedClean=True,
        )
        p = dict(project, base=base, destination="child")
        row = dict(project, destination="child", kind="fork", key="example")
        reply = json.dumps(
            dict(sprite_name="child", sprite=dict(id="sprite-two"), checkpoint="v1")
        )
        with (
            patch.object(
                rt, "info", return_value=dict(metadata, current_checkpoint_id="v1")
            ),
            patch.object(rt, "run", return_value=reply),
            patch.object(rt, "execute", return_value=1),
        ):
            rt.supervise(p, row, rt.root / "record", False)
            self.assertEqual(row["state"], "unknown")
            self.assertEqual(row["child"], "sprite-two")
            self.assertNotIn("linked", row)
        with (
            patch.object(
                rt, "info", return_value=dict(metadata, current_checkpoint_id="v1")
            ),
            patch.object(rt, "run", return_value=reply),
            patch.object(rt, "execute", return_value=0),
        ):
            rt.supervise(p, row, rt.root / "record", False)
            linked = rt.select(dict(projects=[p]), "one", [row])
            self.assertEqual(linked["id"], "sprite-two")
            self.assertNotIn("base", linked)

    def test_overlap_and_checkpoint(self):
        active = [dict(kind="review", state="running")]
        for kind in ("review", "build", "checkpoint", "transfer"):
            self.assertRaises(ValueError, rt.launch, project, kind, active, None)
        with patch.object(rt.os, "fork", return_value=1):
            rt.launch(project, "check", active, None)
        self.assertEqual(rt.records()[0]["state"], "unknown")

    def test_guest_text_hidden(self):
        with patch.object(rt, "execute", return_value=27):
            self.assertRaises(ValueError, rt.recover, project, dict(key="example"))
        (self.home / "info").write_text(
            json.dumps(dict(metadata, status="private-sentinel"))
        )
        self.assertNotIn("private-sentinel", json.dumps(self.invoke("observe")))

    def test_explicit_binary(self):
        self.assertEqual(rt.binary(rt.fly), rt.fly)
        self.assertRaises(ValueError, rt.binary, "./fly")


if __name__ == "__main__":
    unittest.main()
