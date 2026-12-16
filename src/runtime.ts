// Embedded so installed workers never resolve scripts from an open project.
export const runtime = String.raw`
import fcntl
import hashlib
import json
import math
import os
import re
import secrets
import shlex
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

root = Path.home() / ".config" / "sprites-two"
SAFE_ENV_KEYS = (
    "XDG_CONFIG_HOME",
    "FLY_CONFIG_DIR",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    "https_proxy",
    "http_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "LANG",
    "LC_ALL",
)


def build_env():
    out = dict(
        HOME=str(Path.home()),
        PATH="/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin",
        FLY_NO_UPDATE_CHECK="1",
        FLY_NO_PROMPT="1",
        CURL_HOME=str(root),
        GIT_CONFIG_NOSYSTEM="1",
        GIT_CONFIG_GLOBAL="/dev/null",
        GIT_TERMINAL_PROMPT="0",
    )
    for key in SAFE_ENV_KEYS:
        val = os.environ.get(key)
        if val:
            out[key] = val
    return out


env = build_env()
slug = r"[a-z0-9][a-z0-9-]{0,62}"
oid = r"[0-9a-f]{40}"
op_key = r"[0-9a-f]{32}"
FORK_TIMEOUT = 600
CHECKPOINT_TIMEOUT = 600
MAX_BUNDLE_BYTES = 16 * 1024 * 1024
CLIENT_BINS = ("ssh", "fly", "flyctl", "autossh", "sshuttle")

_active_pid_file = None
_terminated = False


class SafeError(ValueError):
    def __init__(self, code="runtime_failed"):
        super().__init__(code)
        self.code = code


class PreFlightError(SafeError):
    def __init__(self, code="preflight_failed"):
        super().__init__(code)


def require(ok, code="invalid_state"):
    if not ok:
        raise SafeError(code)


def digest(data):
    return hashlib.sha256(
        json.dumps(data, sort_keys=True).encode("utf-8")
    ).hexdigest()


def save(path, obj):
    tmp_name = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=root, mode="w", encoding="utf-8", delete=False
        ) as fp:
            tmp_name = fp.name
            json.dump(obj, fp)
            fp.flush()
            os.fsync(fp.fileno())
        os.replace(tmp_name, path)
        tmp_name = None
    finally:
        if tmp_name is not None:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
    fd = os.open(root, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _write_pid_file(pid_file, child_pid=None):
    if pid_file is None:
        return
    try:
        lines = [str(os.getpid())]
        if child_pid is not None:
            lines.append(str(child_pid))
        pid_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
    except OSError:
        pass


def on_term(_signum, _frame):
    global _terminated
    if not _terminated:
        _terminated = True
        raise SafeError("terminated")


def _run_managed(args, timeout=15, input_data=None, capture=True):
    if _terminated:
        raise SafeError("terminated")
    proc = subprocess.Popen(
        args,
        env=env,
        cwd=root,
        stdin=subprocess.PIPE if input_data is not None else subprocess.DEVNULL,
        stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        _write_pid_file(_active_pid_file, proc.pid)
        out, _ = proc.communicate(input=input_data, timeout=timeout)
        return proc.returncode, out if out is not None else b""
    except (subprocess.TimeoutExpired, SafeError):
        try:
            proc.terminate()
            proc.communicate(timeout=3)
        except Exception:
            try:
                proc.kill()
                proc.communicate(timeout=3)
            except Exception:
                pass
        raise
    finally:
        _write_pid_file(_active_pid_file, None)


def run(args, timeout=15):
    code, out = _run_managed(args, timeout=timeout, input_data=None, capture=True)
    if code != 0:
        raise subprocess.CalledProcessError(code, args, output=out)
    return out


def binary(path):
    candidates = (
        [path]
        if path
        else [
            str(Path(d) / n)
            for d in env["PATH"].split(":")
            for n in ("fly", "flyctl")
        ]
    )
    for file in candidates:
        if not isinstance(file, str) or not file:
            continue
        p_file = Path(file)
        if not p_file.is_absolute() or not p_file.is_file() or not os.access(file, os.X_OK):
            continue
        try:
            m = re.match(
                rb"fly(?:ctl)? v(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?(?:\s|$)",
                run([file, "version"]),
            )
            if m:
                ver = tuple(map(int, m.groups()[:3]))
                pre = m.group(4)
                if ver > (0, 5, 34) or (ver == (0, 5, 34) and not pre):
                    return file
        except Exception:
            pass
    raise SafeError("fly_unavailable")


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
    require(isinstance(x, dict), "identity_invalid")
    require(
        x.get("organization") == p["org"]
        and x.get("id") == p["id"]
        and x.get("name") == p["name"],
        "identity_mismatch",
    )
    url_settings = x.get("url_settings")
    require(
        x.get("backend") == "sprites_2"
        and isinstance(url_settings, dict)
        and url_settings.get("auth") == "sprite",
        "privacy_violation",
    )
    for rule in (url_settings.get("services") or {}).values():
        require(isinstance(rule, dict) and rule.get("auth") == "sprite", "privacy_violation")
    for service in (x.get("services") or {}).values():
        require(
            isinstance(service, dict)
            and (
                service.get("exposure") in ("authenticated", "internal")
                or (not service.get("endpoint") and not service.get("exposure"))
            ),
            "privacy_violation",
        )
    return x


def _valid_rate(val):
    return (
        not isinstance(val, bool)
        and isinstance(val, (int, float))
        and math.isfinite(val)
        and val >= 0
    )


def usage(p):
    u = json.loads(run(cli(p, "usage", "--start", "24h", "--json")))
    require(isinstance(u, dict) and isinstance(u.get("usage"), list), "usage_invalid")
    cpu = 0.0
    for b in u["usage"]:
        require(isinstance(b, dict), "usage_invalid")
        sec = b.get("cpu_time_sec")
        require(_valid_rate(sec), "usage_invalid")
        cpu += sec
    require(math.isfinite(cpu) and cpu >= 0, "usage_invalid")
    cost = "cost unknown"
    if "cpuUsdPerSecond" in p:
        rate = p["cpuUsdPerSecond"]
        require(_valid_rate(rate), "config_invalid")
        amount = cpu * rate
        require(math.isfinite(amount) and amount >= 0, "usage_invalid")
        cost = f"~USD {amount:.5f} CPU only (configured rate)"
    # Treat omitted "partial" as complete (False); treat True or any non-bool value as partial.
    partial_raw = u.get("partial", False)
    is_partial = True if not isinstance(partial_raw, bool) else partial_raw
    return f"Fly · last 24h · {cpu:.2f} CPU s · {cost}" + (
        " · partial" if is_partial else ""
    )


def _classify_client(exe, args):
    comm = Path(exe).name
    if comm in CLIENT_BINS:
        return comm
    first = Path(args.split(None, 1)[0]).name if args.strip() else ""
    if first in CLIENT_BINS:
        return first
    if comm.lower().startswith("python") or first.lower().startswith("python"):
        if re.search(
            r"(?:^|\s)(?:-m\s+sshuttle(?:\s|$)|(?:[^\s]*/)?sshuttle(?:\s|$))", args
        ):
            return "sshuttle"
    return None


def _parse_etime(age):
    m = re.fullmatch(r"(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)", age)
    if not m:
        return None
    days, hours, mins, secs = (int(v) if v is not None else 0 for v in m.groups())
    return days * 86400 + hours * 3600 + mins * 60 + secs


def _has_port_forward(client_kind, args):
    if re.search(r"(?:^|\s)--port-forward(?:\s|=|$)", args):
        return True
    if re.search(
        r"(?:^|\s|/)(?:fly|flyctl)\s+(?:sprites\s+)?proxy(?:\s|$)", args
    ):
        return True
    if client_kind in ("ssh", "autossh"):
        if re.search(r"(?:^|\s)-[A-Za-z]*[LRDWJ]", args):
            return True
        if re.search(
            r"(?:Local|Remote|Dynamic)Forward=|Proxy(?:Jump|Command)=", args
        ):
            return True
    return False


def clients(p, owned_pids=None):
    names = [p["name"], *p.get("aliases", [])]
    skip = set(owned_pids or ())
    skip.add(os.getpid())
    # BSD ps truncates a long command path when another column follows comm.
    # ucomm gives the executable name on macOS. Linux comm already does so.
    comm_col = "ucomm=" if sys.platform == "darwin" else "comm="
    hints = set()
    for line in (
        run(["ps", "-axww", "-o", f"pid=,etime=,{comm_col},args="])
        .decode("utf-8", errors="replace")
        .splitlines()
    ):
        parts = line.split(None, 3)
        if len(parts) < 4:
            continue
        pid_s, age, exe, args = parts
        if not pid_s.isdigit():
            continue
        if int(pid_s) in skip:
            continue
        elapsed = _parse_etime(age)
        if elapsed is None:
            continue
        client_kind = _classify_client(exe, args)
        if not client_kind:
            continue
        old = elapsed >= 900
        if not any(
            re.search(r"(?<![\w-])" + re.escape(n) + r"(?![\w-])", args)
            for n in names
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
        if _has_port_forward(client_kind, args):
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
    code, _ = _run_managed(cmd, timeout=None, input_data=data, capture=False)
    return code


def target(p):
    return (
        'set -eu; cd "$HOME/project" 2>/dev/null || exit 43; '
        'test "$(cat "$HOME/.sprites-two/id" 2>/dev/null || true)" = '
        + shlex.quote(p["id"])
        + " || exit 43; "
    )


def _validate_fork_local(p):
    base = p.get("base")
    if not isinstance(base, dict):
        raise PreFlightError("config_invalid")
    if not (
        isinstance(base.get("marker"), str)
        and re.fullmatch(slug, base["marker"])
        and base.get("approvedClean") is True
        and isinstance(base.get("checkpoint"), str)
        and re.fullmatch(slug, base["checkpoint"])
        and isinstance(p.get("destination"), str)
        and re.fullmatch(slug, p["destination"])
        and p["destination"] != base.get("name")
        and isinstance(p.get("tailscale", False), bool)
    ):
        raise PreFlightError("preflight_failed")


def provision(p, row, path, base_info=None):
    _validate_fork_local(p)
    if base_info is None:
        try:
            x = info(p)
        except Exception:
            raise PreFlightError("identity_mismatch")
    else:
        x = base_info
    config = x.get("config") or {}
    if not isinstance(config, dict):
        raise PreFlightError("preflight_failed")
    if not (
        not config.get("ephemeral_disk")
        and config.get("auto_idle", True) in (True, "warm", "suspend")
    ):
        raise PreFlightError("preflight_failed")
    if not (not x.get("services") and not config.get("init") and not x.get("labels")):
        raise PreFlightError("preflight_failed")
    base = p["base"]
    cur_cp = x.get("current_checkpoint_id")
    if not (isinstance(cur_cp, str) and cur_cp.split(":")[-1] == base["checkpoint"]):
        raise PreFlightError("preflight_failed")
    if not (not x.get("secret_env_names") and not config.get("image_auth")):
        raise PreFlightError("preflight_failed")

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
            FORK_TIMEOUT,
        )
    )
    require(
        isinstance(out, dict)
        and out.get("sprite_name") == p["destination"]
        and out.get("checkpoint") == base["checkpoint"]
        and isinstance(out.get("sprite"), dict),
        "fork_uncertain",
    )
    child_id = out["sprite"].get("id")
    require(
        isinstance(child_id, str)
        and re.fullmatch(slug, child_id)
        and child_id != p["id"],
        "fork_uncertain",
    )
    child = dict(p, name=p["destination"], id=child_id)
    row["child"] = child["id"]
    save(path, row)
    created = info(child)
    require(
        not created.get("services") and not created.get("secret_env_names"),
        "fork_uncertain",
    )
    origin = created.get("fork_origin")
    if origin is not None:
        require(isinstance(origin, dict), "fork_uncertain")
        origin_cp = origin.get("checkpoint_id")
        src_ref = origin.get("source_compute_ref")
        valid_refs = {
            p["name"],
            "default/" + p["name"],
            p["org"] + "/" + p["name"],
            p["id"],
        }
        require(
            isinstance(origin_cp, str)
            and origin_cp.split(":")[-1] == base["checkpoint"]
            and isinstance(src_ref, str)
            and src_ref in valid_refs,
            "fork_uncertain",
        )
    ts_precheck = ""
    if p.get("tailscale"):
        ts_precheck = (
            "command -v tailscale >/dev/null\n"
            "tailscale set --hostname="
            + shlex.quote(child["name"])
            + " --accept-routes=false\n"
        )
    script = (
        "set -eu\n"
        "umask 077\n"
        'cd "$HOME"\n'
        'test "$(cat .clean-base)" = '
        + shlex.quote(base["marker"])
        + "\n"
        "for name in .ssh .codex .git-credentials .fly .config/gh .sprites-two; do\n"
        '  test ! -e "$name"; test ! -L "$name"\n'
        "done\n"
        "if test -e /var/lib/tailscale || test -L /var/lib/tailscale; then\n"
        "  test ! -L /var/lib/tailscale; test -d /var/lib/tailscale; test -r /var/lib/tailscale; test -x /var/lib/tailscale\n"
        "  test ! -e /var/lib/tailscale/tailscaled.state; test ! -L /var/lib/tailscale/tailscaled.state\n"
        "fi\n"
        "git --version\n"
        "codex --version\n"
        "command -v ssh-keygen\n"
        + ts_precheck
        + "mkdir .sprites-two\n"
        + "printf '%s\\n' "
        + shlex.quote(child["id"])
        + " >.sprites-two/id\n"
        + "ssh-keygen -q -t ed25519 -N '' -f .sprites-two/identity\n"
        + "mkdir -p project\n"
        + "cd project\n"
        + "git init -q\n"
    )
    require(execute(child, script) == 0, "fork_init_failed")
    row["linked"] = True


def valid_bundle_config(b):
    if not isinstance(b, dict):
        return False
    repo = b.get("repo")
    base = b.get("base")
    tip = b.get("tip")
    return (
        isinstance(repo, str)
        and bool(repo)
        and Path(repo).is_absolute()
        and isinstance(base, str)
        and bool(re.fullmatch(oid, base))
        and isinstance(tip, str)
        and bool(re.fullmatch(oid, tip))
        and base != tip
    )


def bundle(p):
    b = p.get("bundle")
    require(valid_bundle_config(b), "bundle_invalid")
    base, tip = b["base"], b["tip"]
    repo = Path(b["repo"])
    require(repo.is_dir(), "bundle_invalid")

    def git(*args):
        return run(
            [
                "git",
                "-C",
                str(repo),
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.fsmonitor=false",
                "--no-replace-objects",
                *args,
            ]
        )

    require(git("rev-parse", "HEAD").decode("utf-8").strip() == tip, "bundle_invalid")
    git("merge-base", "--is-ancestor", base, tip)
    require(not git("rev-list", "--merges", base + ".." + tip), "bundle_invalid")
    with tempfile.TemporaryDirectory(dir=root) as d:
        file = str(Path(d) / "work.bundle")
        # Bind the export to the reviewed tip even if the working branch moves.
        objects = (
            git("rev-parse", "--path-format=absolute", "--git-path", "objects")
            .decode("utf-8")
            .strip()
        )
        require(
            bool(objects)
            and Path(objects).is_absolute()
            and "\n" not in objects
            and "\r" not in objects
            and not objects.startswith(("#", '"')),
            "bundle_invalid",
        )
        scratch = Path(d) / "scratch"
        run(
            [
                "git",
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.fsmonitor=false",
                "init",
                "--bare",
                "-q",
                str(scratch),
            ]
        )
        (scratch / "objects/info/alternates").write_text(
            objects + "\n", encoding="utf-8"
        )
        (scratch / "HEAD").write_text(tip + "\n", encoding="utf-8")
        run(
            [
                "git",
                "-C",
                str(scratch),
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.fsmonitor=false",
                "--no-replace-objects",
                "bundle",
                "create",
                file,
                base + "..HEAD",
            ]
        )
        git("bundle", "verify", file)
        require(
            git("bundle", "list-heads", file).split() == [tip.encode(), b"HEAD"],
            "bundle_invalid",
        )
        require(
            git("rev-parse", "HEAD").decode("utf-8").strip() == tip, "bundle_invalid"
        )
        bundle_size = Path(file).stat().st_size
        require(0 < bundle_size <= MAX_BUNDLE_BYTES, "bundle_too_large")
        return Path(file).read_bytes()


def transfer(p, data=None):
    if data is None:
        data = bundle(p)
    b = p["bundle"]
    q_base = shlex.quote(b["base"])
    q_tip = shlex.quote(b["tip"])
    q_ref = shlex.quote("refs/sprites/" + b["tip"])
    script = (
        target(p)
        + "umask 077\n"
        + "git show-ref --verify --quiet "
        + q_ref
        + " && exit 43\n"
        + "file=$(mktemp)\n"
        + 'trap \'rm -f "$file"\' EXIT\n'
        + 'cat >"$file"\n'
        + "git cat-file -e "
        + q_base
        + " || exit 43\n"
        + 'git bundle verify "$file" || exit 43\n'
        + 'git -c fetch.fsckObjects=true fetch --no-tags "$file" HEAD\n'
        + 'test "$(git rev-parse FETCH_HEAD)" = '
        + q_tip
        + "\n"
        + "git update-ref "
        + q_ref
        + " FETCH_HEAD ''\n"
    )
    code = execute(p, script, data)
    if code == 43:
        return "failed"
    require(code == 0, "transfer_uncertain")
    return "success"


def job(p, row):
    kind = row["kind"]
    require(isinstance(row.get("key"), str) and re.fullmatch(op_key, row["key"]), "journal_invalid")
    action = {
        "review": """codex exec --sandbox read-only -o "$dir/report.md" 'Review this repository and save no changes'""",
        "build": """codex exec --sandbox workspace-write -o "$dir/report.md" 'Implement the instructions in TASK.md and run tests'""",
        "check": "git fsck --no-progress",
    }[kind]
    precheck = "test -f TASK.md || exit 43\n" if kind == "build" else ""
    q_key = shlex.quote(row["key"])
    script = (
        target(p)
        + "umask 077\n"
        + precheck
        + 'dir="$HOME/.sprites-two/"'
        + q_key
        + "\n"
        + 'mkdir "$dir"\n'
        + "result=failed\n"
        + "if "
        + action
        + " >/dev/null 2>&1; then result=success; fi\n"
        + 'echo "$result" >"$dir/tmp"\n'
        + 'mv "$dir/tmp" "$dir/result"\n'
        + 'test "$result" = success || exit 42\n'
    )
    code = execute(p, script)
    if code == 43:
        return "failed"
    require(code in (0, 42), "job_uncertain")
    return "success" if code == 0 else "failed"


def recover(p, row):
    require(isinstance(row.get("key"), str) and re.fullmatch(op_key, row["key"]), "journal_invalid")
    q_key = shlex.quote(row["key"])
    script = (
        target(p)
        + 'case "$(cat "$HOME/.sprites-two/"'
        + q_key
        + '"/result")" in success) exit 0;; failed) exit 42;; *) exit 1;; esac'
    )
    code = execute(p, script)
    require(code in (0, 42), "recover_uncertain")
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
        row = json.loads(path.read_text(encoding="utf-8"))
        require(isinstance(row, dict), "journal_invalid")
        key = row.get("key")
        require(
            isinstance(key, str)
            and re.fullmatch(op_key, key)
            and path.name == "op-" + key + ".json",
            "journal_invalid",
        )
        if row.get("state") == "running":
            lease_path = root / key
            if not lease_path.exists():
                row = json.loads(path.read_text(encoding="utf-8"))
                if row.get("state") == "running":
                    row["state"] = "unknown"
            else:
                with lease_path.open("a", encoding="utf-8") as lease:
                    if not locked(lease):
                        row = json.loads(path.read_text(encoding="utf-8"))
                        if row.get("state") == "running":
                            row["state"] = "unknown"
                        else:
                            try:
                                lease_path.unlink()
                            except OSError:
                                pass
        rows.append(row)
    return sorted(rows, key=lambda r: r["at"], reverse=True)


def live_owned_pids(rows):
    pids = set()
    for r in rows:
        if r.get("state") != "running":
            continue
        pid_file = root / ("pid-" + r["key"])
        if not pid_file.exists():
            continue
        try:
            for line in pid_file.read_text(encoding="utf-8").splitlines():
                if line.strip().isdigit():
                    pids.add(int(line.strip()))
        except OSError:
            pass
    return pids


def supervise(p, row, path, probe, lease=None, transfer_data=None):
    global _active_pid_file, _terminated
    _terminated = False
    key = row.get("key", "")
    pid_file = root / ("pid-" + key) if re.fullmatch(op_key, str(key)) else None
    _active_pid_file = pid_file
    _write_pid_file(pid_file, None)

    old_handler = None
    try:
        old_handler = signal.signal(signal.SIGTERM, on_term)
    except ValueError:
        old_handler = None

    try:
        try:
            target_info = info(p)
        except Exception:
            if probe:
                raise
            raise PreFlightError("identity_mismatch")
        kind = row["kind"]
        if probe:
            state = recover(p, row)
        elif kind in jobs:
            state = job(p, row)
        else:
            if kind == "checkpoint":
                result = json.loads(
                    run(cli(p, "checkpoint create", "--json"), CHECKPOINT_TIMEOUT)
                )
                require(
                    isinstance(result, dict)
                    and result.get("sprite") == p["name"]
                    and isinstance(result.get("checkpoint"), str)
                    and re.fullmatch(slug, result["checkpoint"]),
                    "checkpoint_uncertain",
                )
                row["checkpoint"] = result["checkpoint"]
                state = "success"
            elif kind == "fork":
                provision(p, row, path, base_info=target_info)
                state = "success"
            elif kind == "transfer":
                state = transfer(p, transfer_data)
            else:
                raise PreFlightError("invalid_action")
    except PreFlightError:
        state = "unknown" if probe else "failed"
        if not probe and row["kind"] == "fork":
            row["beforeSubmission"] = True
    except Exception:
        state = "unknown"
    finally:
        if old_handler is not None:
            try:
                signal.signal(signal.SIGTERM, old_handler)
            except ValueError:
                pass
        _active_pid_file = None
        if pid_file is not None:
            try:
                pid_file.unlink()
            except OSError:
                pass
        row.update(state=state, ended=int(time.time() * 1000))
        save(path, row)
        if lease is not None:
            if re.fullmatch(op_key, str(key)):
                try:
                    (root / key).unlink()
                except OSError:
                    pass
            try:
                lease.close()
            except OSError:
                pass


def launch(p, action, active, gate, transfer_data=None):
    probe = action.startswith("recover-")
    if probe:
        try:
            row = next(
                r
                for r in active
                if "recover-" + r["key"] == action
                and r["kind"] in jobs
                and r["state"] == "unknown"
            )
        except StopIteration:
            raise SafeError("action_blocked")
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
            ),
            "action_blocked",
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
    lease = (root / row["key"]).open("a", encoding="utf-8")
    try:
        require(not locked(lease), "action_blocked")
        row["state"] = "running"
        path = root / ("op-" + row["key"] + ".json")
        save(path, row)
        pid = os.fork()
        if pid == 0:
            try:
                if gate is not None:
                    gate.close()
                os.setsid()
                null = os.open(os.devnull, os.O_RDWR)
                try:
                    for fd in range(3):
                        os.dup2(null, fd)
                finally:
                    if null > 2:
                        os.close(null)
                if os.fork() == 0:
                    supervise(p, row, path, probe, lease, transfer_data)
            finally:
                os._exit(0)
        try:
            os.waitpid(pid, 0)
        except ChildProcessError:
            pass
    finally:
        lease.close()


def select(cfg, workspace, rows):
    require(isinstance(cfg, dict) and isinstance(cfg.get("projects"), list), "config_invalid")
    require(isinstance(workspace, str) and bool(workspace), "workspace_unlinked")
    seen_workspaces = set()
    seen_ids = set()
    seen_names = set()
    seen_destinations = set()
    base_ids = set()
    base_names = set()
    selected = None

    for q in cfg["projects"]:
        require(isinstance(q, dict), "config_invalid")
        q_ws = q.get("workspace")
        q_org = q.get("org")
        require(isinstance(q_ws, str) and bool(q_ws), "config_invalid")
        require(q_ws not in seen_workspaces, "config_invalid")
        seen_workspaces.add(q_ws)
        require(isinstance(q_org, str) and re.fullmatch(slug, q_org), "config_invalid")
        if "aliases" in q:
            aliases = q["aliases"]
            require(
                isinstance(aliases, list)
                and all(isinstance(a, str) and bool(a.strip()) for a in aliases),
                "config_invalid",
            )
        if "tailscale" in q:
            require(isinstance(q["tailscale"], bool), "config_invalid")
        if "cpuUsdPerSecond" in q:
            require(_valid_rate(q["cpuUsdPerSecond"]), "config_invalid")
        if "base" in q:
            q_base = q["base"]
            require(isinstance(q_base, dict), "config_invalid")
            q_dest = q.get("destination")
            require(isinstance(q_dest, str) and re.fullmatch(slug, q_dest), "config_invalid")
            for bk in ("name", "id", "checkpoint"):
                require(
                    isinstance(q_base.get(bk), str) and re.fullmatch(slug, q_base[bk]),
                    "config_invalid",
                )
            require(q_dest != q_base["name"], "config_invalid")
            require((q_org, q_dest) not in seen_destinations, "config_invalid")
            require((q_org, q_dest) not in seen_names, "config_invalid")
            seen_destinations.add((q_org, q_dest))
            seen_names.add((q_org, q_dest))
            base_ids.add((q_org, q_base["id"]))
            base_names.add((q_org, q_base["name"]))
        else:
            q_name = q.get("name")
            q_id = q.get("id")
            require(
                isinstance(q_name, str)
                and re.fullmatch(slug, q_name)
                and isinstance(q_id, str)
                and re.fullmatch(slug, q_id),
                "config_invalid",
            )
            require((q_org, q_id) not in seen_ids, "config_invalid")
            require((q_org, q_name) not in seen_names, "config_invalid")
            seen_ids.add((q_org, q_id))
            seen_names.add((q_org, q_name))
        if q_ws == workspace:
            selected = q

    require(selected is not None, "workspace_unlinked")
    p = selected.copy()
    if "base" in p:
        p["base"] = p["base"].copy()
        p.update(name=p["base"]["name"], id=p["base"]["id"])
        forks = [
            r
            for r in rows
            if r.get("kind") == "fork"
            and r.get("destination") == p["destination"]
            and r["org"] == p["org"]
        ]
        if forks:
            r = forks[0]
            require(r["workspace"] == workspace and r["id"] == p["id"], "config_invalid")
            if r.get("linked"):
                child_id = r.get("child")
                require(
                    isinstance(child_id, str) and re.fullmatch(slug, child_id),
                    "journal_invalid",
                )
                require((p["org"], child_id) not in seen_ids, "config_invalid")
                p.update(name=r["destination"], id=child_id)
                del p["base"]
    for key in ("name", "org", "id"):
        require(isinstance(p.get(key), str) and re.fullmatch(slug, p[key]), "config_invalid")
    if "base" not in p:
        require((p["org"], p["id"]) not in base_ids, "config_invalid")
        require((p["org"], p["name"]) not in base_names, "config_invalid")
    return p


def own_records(p, rows):
    if "base" in p:
        return [
            r
            for r in rows
            if r["org"] == p["org"]
            and r["id"] == p["id"]
            and r.get("workspace") == p["workspace"]
            and r.get("destination") == p["destination"]
        ]
    return [
        r
        for r in rows
        if r["org"] == p["org"]
        and (
            r["id"] == p["id"]
            or (r.get("kind") == "fork" and r.get("child") == p["id"])
        )
    ]


def _public_row(r):
    out = {k: r[k] for k in ("key", "kind", "state", "at")}
    for opt in ("ended", "checkpoint", "child"):
        if opt in r and r[opt] is not None:
            out[opt] = r[opt]
    return out


def main(req):
    global fly
    os.umask(0o077)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    for path in (root, root / "config.json"):
        require(
            path.exists()
            and not path.is_symlink()
            and path.stat().st_uid == os.getuid()
            and not path.stat().st_mode & 0o077,
            "root_permissions",
        )
    cfg = json.loads((root / "config.json").read_text(encoding="utf-8"))
    require(isinstance(req, dict), "invalid_request")
    ws = req.get("workspace")
    action = req.get("action")
    require(isinstance(action, str) and bool(action), "invalid_request")
    with (root / "gate").open("a", encoding="utf-8") as gate:
        fcntl.flock(gate, fcntl.LOCK_EX)
        rows = records()
        p = select(cfg, ws, rows)
        own = own_records(p, rows)
        active = [r for r in own if r["state"] in ("running", "unknown")]
        relevant = list(own)
        if "base" in p:
            for r in rows:
                if (
                    r not in relevant
                    and r.get("org") == p["org"]
                    and r.get("destination") == p["destination"]
                ):
                    relevant.append(r)
        revision = digest([p, cfg.get("fly"), relevant])
        bundle_ok = "bundle" in p and valid_bundle_config(p["bundle"])
        options = ["fork"] if "base" in p else [*jobs, "checkpoint"]
        if "base" not in p and bundle_ok:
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
            require(action in options, "action_blocked")
            require(req.get("revision") == revision, "revision_mismatch")
            transfer_data = None
            if action == "fork":
                require(
                    not any(
                        r.get("destination") == p.get("destination")
                        and r["org"] == p["org"]
                        and not (
                            r.get("state") == "failed"
                            and r.get("beforeSubmission") is True
                            and not r.get("child")
                        )
                        for r in rows
                    ),
                    "fork_exists",
                )
                _validate_fork_local(p)
            elif action == "transfer":
                transfer_data = bundle(p)
            launch(p, action, active, gate, transfer_data=transfer_data)
            return {"accepted": True}
        owned_pids = live_owned_pids(rows)
        cache = root / ("seen-" + digest([p["org"], p["id"]]))
        cached_obs = (
            json.loads(cache.read_text(encoding="utf-8"))
            if cache.exists()
            else dict(state="unknown", at=0, hints=[])
        )
    if action == "observe":
        try:
            obs = observe(p)
        except Exception:
            obs = dict(
                state="unknown",
                at=int(time.time() * 1000),
                hints=["Identity, privacy or Fly read failed"],
            )
        with (root / "gate").open("a", encoding="utf-8") as gate:
            fcntl.flock(gate, fcntl.LOCK_EX)
            last = json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
            if obs["at"] >= last.get("at", 0):
                if obs["state"] == "running":
                    since = (
                        last.get("since", obs["at"])
                        if last.get("state") == "running"
                        else obs["at"]
                    )
                    obs["since"] = since
                    if obs["at"] - obs["since"] >= 900000:
                        obs["hints"].append(
                            "Running observations ≥15 min apart · check clients and holds"
                        )
                save(cache, obs)
                cached_obs = obs
            else:
                cached_obs = last
    obs = dict(cached_obs)
    obs["hints"] = list(obs.get("hints") or [])
    try:
        obs["hints"] += clients(p, owned_pids=owned_pids)
    except Exception:
        obs["hints"].append("Local clients unknown")
    title = p["org"] + "/" + p["name"]
    if "base" in p:
        title += " → " + p["destination"] + " @ " + p["base"]["checkpoint"]
    if "base" not in p and "bundle" in p:
        if bundle_ok:
            if "transfer" in options:
                b = p["bundle"]
                obs["hints"].append("Transfer " + b["base"] + ".." + b["tip"])
        else:
            obs["hints"].append(
                "Transfer configuration invalid · check repo, base and tip"
            )
    latest = next((r.get("checkpoint") for r in own if r.get("checkpoint")), None)
    if latest:
        obs["hints"].append("Latest owned checkpoint · " + latest)
    visible = active + [r for r in own if r not in active][:8]
    return dict(
        title=title,
        revision=revision,
        options=options,
        rows=[_public_row(r) for r in visible],
        **obs,
    )


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, on_term)
    try:
        print(json.dumps(main(json.loads(sys.stdin.readline()))))
    except SafeError as exc:
        print(json.dumps({"error": exc.code}))
    except Exception:
        print(json.dumps({"error": "runtime_failed"}))
`;
