// Embedded so installed workers never resolve scripts from an open project.
export const runtime = String.raw`
import fcntl
import hashlib
import json
import math
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path

root = Path.home() / ".config" / "sprites-two"
env = dict(
    HOME=str(Path.home()),
    PATH="/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin",
    FLY_NO_UPDATE_CHECK="1",
    FLY_NO_PROMPT="1",
    CURL_HOME=str(root),
    GIT_CONFIG_NOSYSTEM="1",
    GIT_CONFIG_GLOBAL="/dev/null",
    GIT_TERMINAL_PROMPT="0",
)
slug = r"[a-z0-9][a-z0-9-]{0,62}"
oid = r"[0-9a-f]{40}"


def require(ok):
    if not ok:
        raise ValueError()


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def save(path, obj):
    with tempfile.NamedTemporaryFile(dir=root, mode="w", delete=False) as fp:
        json.dump(obj, fp)
        fp.flush()
        os.fsync(fp.fileno())
    os.replace(fp.name, path)
    fd = os.open(root, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def run(args, timeout=15):
    return subprocess.check_output(
        args,
        env=env,
        cwd=root,
        stderr=subprocess.DEVNULL,
        stdin=subprocess.DEVNULL,
        timeout=timeout,
    )


def binary(path):
    for file in (
        [path]
        if path
        else [
            str(Path(d) / n) for d in env["PATH"].split(":") for n in ("fly", "flyctl")
        ]
    ):
        if not Path(file).is_absolute() or not os.access(file, os.X_OK):
            continue
        try:
            m = re.match(rb"fly(?:ctl)? v(\d+)\.(\d+)\.(\d+)\s", run([file, "version"]))
            if m and tuple(map(int, m.groups())) >= (0, 5, 34):
                return file
        except Exception:
            pass
    raise ValueError()


def cli(p, cmd, *args):
    return [
        fly,
        "sprites",
        *cmd.split(),
        "--org",
        p["org"],
        "--sprite",
        p["name"],
        *args,
    ]


def info(p):
    x = json.loads(
        run(
            [
                fly,
                "sprites",
                "api",
                "--org",
                p["org"],
                "/v1/sprites/" + p["name"],
                "-H",
                "Sprites-Api-Version: 2026-12-01",
                "--max-time",
                "10",
            ]
        )
    )
    require(
        x["organization"] == p["org"] and x["id"] == p["id"] and x["name"] == p["name"]
    )
    require(x["backend"] == "sprites_2" and x["url_settings"]["auth"] == "sprite")
    for rule in (x["url_settings"].get("services") or {}).values():
        require(rule.get("auth") == "sprite")
    for service in (x.get("services") or {}).values():
        require(
            service.get("exposure") in ("authenticated", "internal")
            or (not service.get("endpoint") and not service.get("exposure"))
        )
    return x


def usage(p):
    u = json.loads(run(cli(p, "usage", "--start", "24h", "--json")))
    require(u["usage"])
    cpu = sum(b["cpu_time_sec"] for b in u["usage"])
    require(math.isfinite(cpu) and cpu >= 0)
    cost = "cost unknown"
    if "cpuUsdPerSecond" in p:
        amount = cpu * p["cpuUsdPerSecond"]
        require(math.isfinite(amount) and amount >= 0)
        cost = f"~USD {amount:.5f} CPU only (configured rate)"
    return f"Fly · last 24h · {cpu:.2f} CPU s · {cost}" + (
        " · partial" if u.get("partial", True) else ""
    )


def clients(p):
    names = [p["name"], *p.get("aliases", [])]
    hints = set()
    # BSD ps truncates a long command path when another column follows comm.
    # ucomm gives the executable name on macOS. Linux comm already does so.
    executable = "ucomm" if sys.platform == "darwin" else "comm"
    for line in (
        run(["ps", "-axww", "-o", f"etime=,{executable}=,args="])
        .decode(errors="replace")
        .splitlines()
    ):
        parts = line.split(None, 2)
        if len(parts) < 3:
            continue
        age, exe, args = parts
        if Path(exe).name not in ("ssh", "fly", "flyctl", "autossh", "sshuttle"):
            continue
        a = age.split(":")
        old = len(a) > 2 or int(a[0]) >= 15
        if not any(
            re.search(r"(?<![\w-])" + re.escape(n) + r"(?![\w-])", args) for n in names
        ):
            hints.add(
                "Other SSH/Fly client · owner unknown" + (" ≥15 min" if old else "")
            )
            continue
        hints.add(
            "Possible shared client ≥15 min · check owner"
            if old
            else "Possible SSH/Fly client"
        )
        if re.search(r" -[LRD]|\bproxy\b", args):
            hints.add("Possible port forward")
    return sorted(hints)


def observe(p):
    x = info(p)
    state = x.get("status")
    if state not in (
        "running",
        "warm",
        "cold",
        "stopped",
        "suspended",
        "starting",
        "suspending",
    ):
        state = "unknown"
    hints = [str(len(x.get("services") or {})) + " named services · traffic unknown"]
    if (x.get("config") or {}).get("auto_idle") is False:
        hints.append("Automatic idle disabled")
    try:
        hints.append(usage(p))
    except Exception:
        hints.append("Fly usage unavailable")
    return dict(state=state, at=int(time.time() * 1000), hints=hints)


def execute(p, script, data=None):
    # No TTY, browser integration, inherited stdin, auto-forwarding or silence limit.
    cmd = cli(
        p,
        "exec",
        "--no-port-forward",
        "--no-stdin" if data is None else "--stdin",
        "--",
        "sh",
        "-c",
        script,
    )
    return subprocess.run(
        cmd,
        input=data,
        stdin=subprocess.DEVNULL if data is None else None,
        cwd=root,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    ).returncode


def target(p):
    return (
        'set -eu; cd "$HOME/project"; test "$(cat "$HOME/.sprites-two/id")" = '
        + p["id"]
        + "; "
    )


def provision(p, row, path):
    x = info(p)
    config = x["config"]
    require(
        not config.get("ephemeral_disk")
        and config.get("auto_idle", True) in (True, "warm", "suspend")
    )
    require(not x.get("services") and not config.get("init") and not x.get("labels"))
    base = p["base"]
    require(
        re.fullmatch(slug, base["marker"])
        and base["approvedClean"] is True
        and re.fullmatch(slug, base["checkpoint"])
    )
    require(x["current_checkpoint_id"].split(":")[-1] == base["checkpoint"])
    require(not x.get("secret_env_names") and not config.get("image_auth"))
    out = json.loads(
        run(
            cli(
                p,
                "fork",
                "--checkpoint",
                base["checkpoint"],
                "--name",
                p["destination"],
                "--json",
            ),
            None,
        )
    )
    require(
        out["sprite_name"] == p["destination"]
        and out["checkpoint"] == base["checkpoint"]
    )
    child = dict(p, name=p["destination"], id=out["sprite"]["id"])
    require(re.fullmatch(slug, child["id"]) and child["id"] != p["id"])
    row["child"] = child["id"]
    save(path, row)
    created = info(child)
    require(not created.get("services") and not created.get("secret_env_names"))
    if "fork_origin" in created:
        origin = created["fork_origin"]
        require(
            origin["checkpoint_id"] == base["checkpoint"]
            and origin["source_compute_ref"] == "default/" + p["name"]
        )
    script = """set -eu
umask 077
cd "$HOME"
test "$(cat .clean-base)" = %s
for name in .ssh .codex .git-credentials .fly .config/gh .sprites-two /var/lib/tailscale/tailscaled.state; do
  test ! -e "$name"
done
git --version
codex --version
command -v ssh-keygen
mkdir .sprites-two
echo %s >.sprites-two/id
ssh-keygen -q -t ed25519 -N '' -f .sprites-two/identity
mkdir -p project
cd project
git init -q
""" % (base["marker"], child["id"])
    if p.get("tailscale"):
        script += (
            "tailscale set --hostname=" + child["name"] + " --accept-routes=false\n"
        )
    require(execute(child, script) == 0)
    row["linked"] = True


def bundle(p):
    b = p["bundle"]
    base, tip = b["base"], b["tip"]
    require(re.fullmatch(oid, base) and re.fullmatch(oid, tip))
    repo = Path(b["repo"])
    require(repo.is_absolute())

    def git(*args):
        return run(
            [
                "git",
                "-C",
                str(repo),
                "-c",
                "core.hooksPath=/dev/null",
                "--no-replace-objects",
                *args,
            ]
        )

    require(git("rev-parse", "HEAD").decode().strip() == tip)
    git("merge-base", "--is-ancestor", base, tip)
    require(not git("rev-list", "--merges", base + ".." + tip))
    with tempfile.TemporaryDirectory(dir=root) as d:
        file = str(Path(d) / "work.bundle")
        # Bind the export to the reviewed tip even if the working branch moves.
        objects = (
            git("rev-parse", "--path-format=absolute", "--git-path", "objects")
            .decode()
            .strip()
        )
        require("\n" not in objects)
        scratch = Path(d) / "scratch"
        run(["git", "init", "--bare", "-q", str(scratch)])
        (scratch / "objects/info/alternates").write_text(objects + "\n")
        (scratch / "HEAD").write_text(tip + "\n")
        run(["git", "-C", str(scratch), "bundle", "create", file, base + "..HEAD"])
        git("bundle", "verify", file)
        require(git("bundle", "list-heads", file).split() == [tip.encode(), b"HEAD"])
        require(git("rev-parse", "HEAD").decode().strip() == tip)
        return Path(file).read_bytes()


def transfer(p):
    data = bundle(p)
    b = p["bundle"]
    script = (
        target(p)
        + """umask 077
file=$(mktemp)
trap 'rm -f "$file"' EXIT
cat >"$file"
git cat-file -e %s
git bundle verify "$file"
git -c fetch.fsckObjects=true fetch --no-tags "$file" HEAD
test "$(git rev-parse FETCH_HEAD)" = %s
git update-ref refs/sprites/%s FETCH_HEAD ''
"""
        % (b["base"], b["tip"], b["tip"])
    )
    require(execute(p, script, data) == 0)


def job(p, row):
    kind = row["kind"]
    action = {
        "review": """codex exec --sandbox read-only -o "$dir/report.md" 'Review this repository and save no changes'""",
        "build": """codex exec --sandbox workspace-write -o "$dir/report.md" 'Implement the instructions in TASK.md and run tests'""",
        "check": "git fsck --no-progress",
    }[kind]
    marker = '"$HOME/.sprites-two/' + row["key"] + '"'
    script = (
        target(p)
        + """umask 077
mkdir %s
dir=%s
result=failed
if %s >/dev/null 2>&1; then result=success; fi
echo "$result" >"$dir/tmp"
mv "$dir/tmp" "$dir/result"
test "$result" = success || exit 42
"""
        % (marker, marker, action)
    )
    code = execute(p, script)
    require(code in (0, 42))
    return "success" if code == 0 else "failed"


def recover(p, row):
    script = (
        target(p)
        + 'case "$(cat "$HOME/.sprites-two/'
        + row["key"]
        + '/result")" in success) exit 0;; failed) exit 42;; *) exit 1;; esac'
    )
    code = execute(p, script)
    require(code in (0, 42))
    return "success" if code == 0 else "failed"


jobs = ("check", "review", "build")


def locked(fp):
    try:
        fcntl.flock(fp, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return False
    except BlockingIOError:
        return True


def records():
    rows = []
    for path in root.glob("op-*.json"):
        row = json.loads(path.read_text())
        if row["state"] == "running":
            with (root / row["key"]).open("a") as lease:
                if not locked(lease):
                    row = json.loads(path.read_text())
                    if row["state"] == "running":
                        row["state"] = "unknown"
        rows.append(row)
    return sorted(rows, key=lambda r: r["at"], reverse=True)


def supervise(p, row, path, probe):
    try:
        info(p)
        kind = row["kind"]
        if probe:
            state = recover(p, row)
        elif kind in jobs:
            state = job(p, row)
        else:
            if kind == "checkpoint":
                result = json.loads(run(cli(p, "checkpoint create", "--json"), None))
                require(
                    result["sprite"] == p["name"]
                    and re.fullmatch(slug, result["checkpoint"])
                )
                row["checkpoint"] = result["checkpoint"]
            elif kind == "fork":
                provision(p, row, path)
            elif kind == "transfer":
                transfer(p)
            else:
                raise ValueError()
            state = "success"
    except Exception:
        state = "unknown"
    row.update(state=state, ended=int(time.time() * 1000))
    save(path, row)


def launch(p, action, active, gate):
    probe = action.startswith("recover-")
    if probe:
        row = next(
            r
            for r in active
            if "recover-" + r["key"] == action
            and r["kind"] in jobs
            and r["state"] == "unknown"
        )
    else:
        require(
            not active
            or (
                action in jobs
                and all(
                    r["state"] == "running"
                    and r["kind"] in jobs
                    and r["kind"] != action
                    and "build" not in (action, r["kind"])
                    for r in active
                )
            )
        )
        row = dict(
            key=secrets.token_hex(16),
            kind=action,
            workspace=p["workspace"],
            org=p["org"],
            name=p["name"],
            id=p["id"],
            at=int(time.time() * 1000),
        )
        if action == "fork":
            row["destination"] = p["destination"]
    lease = (root / row["key"]).open("a")
    require(not locked(lease))
    row["state"] = "running"
    path = root / ("op-" + row["key"] + ".json")
    save(path, row)
    if os.fork() == 0:
        try:
            gate.close()
            os.setsid()
            null = os.open(os.devnull, os.O_RDWR)
            for fd in range(3):
                os.dup2(null, fd)
            if not os.fork():
                supervise(p, row, path, probe)
        finally:
            os._exit(0)
    lease.close()


def select(cfg, workspace, rows):
    matches = [p for p in cfg["projects"] if p["workspace"] == workspace]
    require(workspace and len(matches) == 1)
    p = matches[0].copy()
    if "base" in p:
        require(
            re.fullmatch(slug, p["destination"])
            and re.fullmatch(slug, p["base"]["checkpoint"])
        )
        p.update(name=p["base"]["name"], id=p["base"]["id"])
        forks = [
            r
            for r in rows
            if r.get("destination") == p["destination"] and r["org"] == p["org"]
        ]
        if forks:
            r = forks[0]
            require(r["workspace"] == workspace and r["id"] == p["id"])
            if r.get("linked"):
                p.update(name=r["destination"], id=r["child"])
                del p["base"]
    for key in ("name", "org", "id"):
        require(re.fullmatch(slug, p[key]))
    if "base" not in p:
        require(
            not any(
                q.get("base", {}).get("id") == p["id"] and q["org"] == p["org"]
                for q in cfg["projects"]
            )
        )
    return p


def main(req):
    global fly
    os.umask(0o077)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    for path in (root, root / "config.json"):
        require(
            not path.is_symlink()
            and path.stat().st_uid == os.getuid()
            and not path.stat().st_mode & 0o077
        )
    cfg = json.loads((root / "config.json").read_text())
    ws = req["workspace"]
    action = req["action"]
    with (root / "gate").open("a") as gate:
        fcntl.flock(gate, fcntl.LOCK_EX)
        rows = records()
        p = select(cfg, ws, rows)
        own = [r for r in rows if (r["org"], r["id"]) == (p["org"], p["id"])]
        active = [r for r in own if r["state"] in ("running", "unknown")]
        revision = digest([cfg, ws, rows])
        options = ["fork"] if "base" in p else [*jobs, "checkpoint"]
        if "base" not in p and "bundle" in p:
            options.append("transfer")
        options += [
            "recover-" + r["key"]
            for r in active
            if r["kind"] in jobs and r["state"] == "unknown"
        ]
        if active:
            options = [
                a
                for a in options
                if a.startswith("recover-")
                or (
                    a in ("review", "check")
                    and all(
                        r["state"] == "running"
                        and r["kind"] in ("review", "check")
                        and r["kind"] != a
                        for r in active
                    )
                )
            ]
        if action != "local":
            fly = binary(cfg.get("fly"))
        if action not in ("local", "observe"):
            require(action in options and req.get("revision") == revision)
            require(
                not any(
                    r.get("destination") == p.get("destination")
                    and r["org"] == p["org"]
                    for r in rows
                )
                if action == "fork"
                else True
            )
            launch(p, action, active, gate)
            return {"accepted": True}
    cache = root / ("seen-" + digest([p["org"], p["id"]]))
    if action == "observe":
        try:
            obs = observe(p)
        except Exception:
            obs = dict(
                state="unknown",
                at=int(time.time() * 1000),
                hints=["Identity, privacy or Fly read failed"],
            )
        if obs["state"] == "running":
            last = json.loads(cache.read_text()) if cache.exists() else {}
            obs["since"] = last.get("since", obs["at"])
            if obs["at"] - obs["since"] >= 900000:
                obs["hints"].append(
                    "Running observations ≥15 min apart · check clients and holds"
                )
        save(cache, obs)
    obs = (
        json.loads(cache.read_text())
        if cache.exists()
        else dict(state="unknown", at=0, hints=[])
    )
    try:
        obs["hints"] += clients(p)
    except Exception:
        obs["hints"].append("Local clients unknown")
    title = p["org"] + "/" + p["name"]
    if "base" in p:
        title += " → " + p["destination"] + " @ " + p["base"]["checkpoint"]
    if "transfer" in options:
        b = p["bundle"]
        require(all(re.fullmatch(oid, b[k]) for k in ("base", "tip")))
        obs["hints"].append("Transfer " + b["base"] + ".." + b["tip"])
    latest = next((r.get("checkpoint") for r in own if r.get("checkpoint")), None)
    if latest:
        obs["hints"].append("Latest owned checkpoint · " + latest)
    visible = active + [r for r in own if r not in active][:8]
    return dict(
        title=title,
        revision=revision,
        options=options,
        rows=[{k: r[k] for k in ("key", "kind", "state", "at")} for r in visible],
        **obs,
    )


if __name__ == "__main__":
    try:
        print(json.dumps(main(json.loads(sys.stdin.readline()))))
    except Exception:
        print('{"error":true}')
`;
