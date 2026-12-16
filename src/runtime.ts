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
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path

controller = os.environ.get("MOONPOOL_PROFILE", "default")
if not re.fullmatch(r"[a-z][a-z0-9-]{0,31}", controller):
    raise ValueError("Invalid Moonpool profile")
root = Path.home() / ".config" / ("sprites-two" if controller == "default"
                                else "sprites-two-" + controller)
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
        ), object_pairs_hook=unique_json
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
    if p.get("_templateCheckpoint") and not script.startswith(ten_shell()):
        script = ten_shell() + script
    cmd = cli(
        p,
        "exec",
        "--no-port-forward",
        "--no-stdin" if data is None else "--stdin",
        "--",
        "/usr/bin/sh" if p.get("_templateCheckpoint") else "sh",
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


def default_settings(x):
    cfg = x.get("config")
    if cfg is None:
        cfg = {}
    if not isinstance(cfg, dict) or any(x.get(k) for k in ("labels", "secret_env_names")):
        return False
    if any(cfg.get(k) for k in ("env", "image_auth", "ephemeral_disk")):
        return False
    services = x.get("services")
    manifest = x.get("service_manifest")
    if services in (None, {}) and manifest in (None, {}) and not cfg.get("init"):
        if set(cfg) - {"auto_idle", "ephemeral_disk", "init", "env", "image_auth"}:
            return False
        return cfg.get("auto_idle", True) is True or cfg.get("auto_idle") in ("warm", "suspend")

    # Only the platform's declarative endpoint, never a command or a process.
    if not (isinstance(services, dict) and set(services) == {"http"}
            and isinstance(manifest, dict) and set(manifest) == {"services", "updated_at", "generation"}
            and isinstance(manifest["generation"], str) and manifest["generation"]
            and type(manifest["updated_at"]) is int):
        return False
    spec = dict(endpoint=dict(port=8080, protocol="http"), restart="always", desired_state="running")
    http = services["http"]
    return (
        isinstance(http, dict)
        and http == dict(spec, grants=[], exposure="authenticated",
                         internal_url=http.get("internal_url"), public_url=http.get("public_url"))
        and re.fullmatch(r"http://[a-z0-9-]+\.sprite\.internal", http["internal_url"] or "")
        and re.fullmatch(r"https://[a-z0-9-]+\.sprites\.app", http["public_url"] or "")
        and manifest["services"] == {"http": spec}
        and x.get("url_settings") == dict(auth="sprite", private_access="admins")
        and x.get("access_policy") == dict(required_labels=[])
        and x.get("labels") == [] and x.get("secret_env_names") == []
        and cfg == dict(init="auto", auto_idle=True, ephemeral_disk=False,
                        image_url=cfg.get("image_url"), image_visibility="public",
                        max_cpus=8, max_disk_gb=100, max_ram_gb=8)
        and cfg["auto_idle"] is True and cfg["ephemeral_disk"] is False
        and re.fullmatch(r"ghcr\.io/superfly/s2-default@sha256:[a-f0-9]{64}", cfg["image_url"] or "")
    )


def base_reference(p, x):
    import base64
    base = p["base"]
    wanted = base["checkpoint"]
    require(all(x.get(k) == p[key] for k, key in
                (("organization", "org"), ("name", "name"), ("id", "id")))
            and base["name"] == p["name"] and base["id"] == p["id"]
            and x.get("backend") == "sprites_2" and re.fullmatch(slug, wanted)
            and (x.get("url_settings") or {}).get("auth") == "sprite"
            and not ({"error", "errors"} & set(x)), "identity_mismatch")
    require(default_settings(x), "preflight_failed")
    current = x.get("current_checkpoint_id")
    volume = x.get("rootfs_volume_id")
    if "rootfs_volume_id" in x:
        require(isinstance(volume, str) and volume and volume.isprintable() and volume == volume.strip(),
                "checkpoint_changed")
        encoded = base64.urlsafe_b64encode(volume.encode()).decode().rstrip("=")
        require(current == "cp:" + encoded + ":" + wanted, "checkpoint_changed")
    else:
        require(current in (wanted, "cp:" + wanted), "checkpoint_changed")
    return current


def scoped_read(p, path):
    data = run(cli(p, "api", "/v1/sprites/" + p["name"] + path,
                   "-H", "Sprites-Api-Version: 2026-12-01", "--max-time", "10",
                   "-w", "%{http_code}"))
    require(data.endswith(b"200"), "checkpoint_history_unavailable")
    return json.loads(data[:-3], object_pairs_hook=unique_json)


def checkpoint(project, info):
    current = base_reference(project, info)
    wanted = project["base"]["checkpoint"]
    try:
        if "rootfs_volume_id" in info:
            # S2 detail has no owner field. Bind both scoped reads to the same
            # immutable Sprite and full volume reference on either side.
            history = scoped_read(project, "/checkpoints")
            detail = scoped_read(project, "/checkpoints/" + wanted)
            fields = {"id", "create_time", "comment", "is_auto"}
            require(isinstance(history, list) and all(
                isinstance(v, dict) and set(v) <= fields and isinstance(v.get("id"), str)
                and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}", v["id"])
                and isinstance(v.get("create_time"), str) and v["create_time"]
                and v.get("is_auto", False) is False for v in history)
                and len({v["id"] for v in history}) == len(history)
                and [v for v in history if v["id"] == wanted] == [detail]
                and base_reference(project, scoped_read(project, "")) == current,
                "checkpoint_history_inconsistent")
            return
        history = json.loads(run(cli(project, "checkpoint list", "--include-auto", "--json")),
                             object_pairs_hook=unique_json)
        detail = json.loads(run(cli(project, "checkpoint info", "--json", wanted)),
                            object_pairs_hook=unique_json)
    except Exception:
        raise SafeError("checkpoint_history_unavailable")

    def identifier(value):
        if isinstance(value, dict):
            keys = {"checkpoint_id", "version_id", "checkpoint", "id"} & set(value)
            require(keys and all(isinstance(value[k], str) for k in keys)
                    and value.get("sprite_id", project["id"]) == project["id"]
                    and value.get("organization", project["org"]) == project["org"]
                    and value.get("sprite_name", project["name"]) == project["name"]
                    and not ({"error", "errors"} & set(value)), "checkpoint_origin")
            identifiers = {value[k].removeprefix("cp:") for k in keys}
            require(len(identifiers) == 1, "checkpoint_history_inconsistent")
            return identifiers.pop()
        require(isinstance(value, str), "checkpoint_history_unavailable")
        return value.removeprefix("cp:")
    if isinstance(history, dict):
        require(set(history) in ({"checkpoints"}, {"versions"}), "checkpoint_history_unavailable")
        history = next(iter(history.values()))
    require(isinstance(history, list), "checkpoint_history_unavailable")
    require(isinstance(detail, dict) and detail.get("sprite_id") == project["id"], "checkpoint_origin")
    require(identifier(detail) == wanted and sum(identifier(v) == wanted for v in history) == 1,
            "checkpoint_history_inconsistent")


TEN_IMAGE = 'ghcr.io/superfly/s2-default@sha256:9548be14359ba28b35de72836bfdc3cbb0d7b767c23310f357d7e3cf12813cf6'
TEN_MANIFEST = 'sha256:f0b4470c8430e379d69fb5d2041ad9cb3bb88aa753f44649fb50ace19e834fd4'
TEN_LOCK = '366efb30555ac0e5e3519dc44f07f8cc446beb4700273c3ed450f1f02ddcd88e'
AZURE_TREE = 'f4b7852eb81d29f2b91d3460b85b2e1d8ff5fd1b29415cea9c024fedb45a8d05'
AZURE_TYPES = '4da1f362d464fa7ca1b556c8ced7548dece7e97d98372a13fac61c6b82e02c39'
TEN_TREE = '46b04f57e29d802ac848f98b9971aa1745e12c4792dec8e4f738db5aad074b0a'
TEN_SYSTEM = '648cf5359a2bc54c0430cbbab62699f030981973c469b6e77fd8fcfc9b99ef36'
TEN_TOOLS = {'agy': {'check': 'verify image runtime libraries',
         'command': '/usr/local/bin/agy',
         'members': {'antigravity': '0d0d3eba22daf29504dd290151c7ed9a4d33b0c6aa0acfc5da27bc3b01d2f029'},
         'target': '/opt/s2-default/share/s2-agents/agy/antigravity',
         'version': '1.2.14'},
 'az': {'check': 'validate Resolute Python layout',
        'command': '/usr/bin/az',
        'members': {'./opt/az/bin/az': '4dfa5aa484fa53225b4861b0df53d01240ebd482d8f7b69855c4727633d5d76c',
                    './opt/az/bin/python3.14': '8a60a81dcfc596a8266b4f86966b5c1bc176e89671cdd2bb7a2fbf6a6dc73fe5',
                    './opt/az/lib/python3.14/site-packages/azure/cli/__main__.py': '4daa7ada917fa9aa1f85972afb8268489a4e386e32a9a28ddaa35f478186555a',
                    './usr/bin/az': '732d82c05ee1b264d3f30221fd51bb234cb7a95d863c0b69526b0c95b60df021'},
        'target': '/usr/bin/az',
        'version': '2.94.1'},
 'codex': {'check': 'review both launchers, rules and hooks',
           'command': '/usr/local/bin/codex',
           'members': {'bin/codex': '1748767b230ebfc3d4ab7e4e254920d0c0ad9691fd8c11f190e7d44511a4a92e'},
           'target': '/opt/s2-default/share/s2-agents/codex/bin/codex',
           'version': '0.159.2'},
 'gh': {'check': 'confirm image Git integration',
        'command': '/usr/local/bin/gh',
        'members': {'gh_2.102.0_linux_amd64/bin/gh': '7469124f706944133d6a169691dd1c6c3511b12e85878d255e044e2948df4c9b'},
        'target': '/usr/local/bin/gh',
        'version': '2.102.0'},
 'grok': {'check': 'select Build agent-host over old shim',
          'command': '/opt/moonpool/bin/grok',
          'members': {'agent-host': 'c2e1e0e9b2fdc73e22ca750b739661e937f235ae5813dd2c4549c350f55bc08a'},
          'target': '/opt/moonpool/bin/grok',
          'version': '2.0.21'},
 'railway': {'check': 'verify direct ELF and loader',
             'command': '/opt/moonpool/bin/railway',
             'members': {'railway': 'd4b8b51231830f12aa88fc2394ed407e9489d0af810a4ef1021da6382d1efa00'},
             'target': '/opt/moonpool/bin/railway',
             'version': '5.89.2'},
 'rex': {'check': 'verify Superlogical binary without service setup',
         'command': '/opt/moonpool/bin/rex',
         'members': {'usr/bin/rex': '302dffb09e4e0eb955bbc43119cf75357cc2955008f6137c1d690d15ebd8a32f'},
         'target': '/opt/moonpool/bin/rex',
         'version': '1.0.1'},
 'supabase': {'check': 'verify standalone CLI without updater',
              'command': '/opt/moonpool/bin/supabase',
              'members': {'supabase': '3451936986c6d57470abe8237dbb8cfc4e7bf503aa37be23dc1ee2c672c6da5b'},
              'target': '/opt/moonpool/bin/supabase',
              'version': '3.6.0'},
 'tailscale': {'check': 'check both binaries, no daemon state',
               'command': '/opt/moonpool/bin/tailscale',
               'members': {'tailscale_1.106.6_amd64/tailscale': '874b57e573419c8500963bdb58e8e32b4da6bceb5495b1bd1e2bc05ee33d5db5',
                           'tailscale_1.106.6_amd64/tailscaled': 'a1c0b6a83d5647bffb94b02f9a2532f19f82f7df47e728ba5242fb134efd21a5'},
               'target': '/opt/moonpool/bin/tailscale',
               'version': '1.106.6'},
 'vercel': {'check': 'seal Node 24 and matching native closure',
            'command': '/opt/moonpool/bin/vercel',
            'members': {'launcher': '6743fea5cd02b1c4a66eb30130c8b483aab9350ed7595f008a522cbd099ecf98',
                        'node': '33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f',
                        'package/bin/vercel': '99d4fa66a857a62e8d9890f892c49dd63a1c7a02c2f6d9ee32385db298a5a876'},
            'target': '/opt/moonpool/bin/vercel',
            'version': '69.2.0'}}

TEN_PATH = "/opt/moonpool/bin:/usr/local/bin:/usr/bin:/bin"


# A protected controller release may pin SHA-256 of an independently reviewed
# build policy. Never discover trust from an envelope, environment or project.
TEN_APPROVALS = frozenset()
TEN_LIBRARIES = {'/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2': '8ca1a184ad6a9326fa2a9aca9b21e78ee73b74eaf2970ee92131e17b1ba531df',
 '/usr/lib/x86_64-linux-gnu/libbz2.so.1.0.4': '7138aeb748f73c150b1d34d67de69139a441910cd7b269076ba3c8b986dea9a7',
 '/usr/lib/x86_64-linux-gnu/libc.so.6': '84039e504775f21108120293af37094656c586ae974c9b9b13aae26463e4a476',
 '/usr/lib/x86_64-linux-gnu/libcrypto.so.3': 'd4e13113857c082b6b514a32e32e88eb160a4cfb654478f3fcb2078db8cc2622',
 '/usr/lib/x86_64-linux-gnu/libdl.so.2': 'bfff839f584e06fb3210ce4411761cdc5c94817e46b61eaabdb83b5bfdf0ee43',
 '/usr/lib/x86_64-linux-gnu/libffi.so.8.2.0': '1a0dc86f787f73e025a6e521056360afcbe70f2a82cd808132fefc2b4ee95daa',
 '/usr/lib/x86_64-linux-gnu/libgcc_s.so.1': '9d339ecb409578d6a5d587e6c537a8f9589b8a13fefba30d167433a4b5758bee',
 '/usr/lib/x86_64-linux-gnu/libm.so.6': '5b6e6e88a31ee02d3b4587bdfe7a116a4cb21b941b1b3af09d03ff59b2212cb0',
 '/usr/lib/x86_64-linux-gnu/libpthread.so.0': '3d3a29603c8a8cd39b6207a2efa5feaa21f8a24d28bd6e58f8c250f7d4f6521c',
 '/usr/lib/x86_64-linux-gnu/libresolv.so.2': 'c6c501bc7eb34ea47a178ad5e12554b65c6e06920caad49e83e8ed519448d916',
 '/usr/lib/x86_64-linux-gnu/librt.so.1': 'c27c0b79b77d6ec7616d03b5a72f3d73fddf8f7def913638576e8e8529148dd2',
 '/usr/lib/x86_64-linux-gnu/libssl.so.3': '54623b6e74fb2349ce584c0becc90e490c8c4b14bee468b0bf45143d7f1441f0',
 '/usr/lib/x86_64-linux-gnu/libstdc++.so.6.0.35': '5bb0d21308f123b6ad46c6f35b42cedfcb8d6d439a53aa3dae04d880aaffdde3',
 '/usr/lib/x86_64-linux-gnu/libuuid.so.1.3.0': '9cd6b04e41f6b9666402541d1647f18555ccda3e66151aae44e7ec11924c560b',
 '/usr/lib/x86_64-linux-gnu/libz.so.1.3.1': '27fa6c6cb94fb5b099ead61758a300dbc392d1dbf307fff6c16a9b8e57fdc9de',
 '/usr/lib/x86_64-linux-gnu/libzstd.so.1.5.7': '060eeb79531d435306665fd78329d8a9dd579f95876c5960bb67937825362a80'}


def ten_collect(request):
    """Bounded local challenge handoff. The entire mailbox is untrusted."""
    nonce = request["nonce"]
    directory = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    query, reply = "challenge-" + nonce, "receipt-" + nonce
    created = False
    try:
        st = os.fstat(directory)
        require(st.st_uid == os.getuid() and not st.st_mode & 0o077, "ten_mailbox")
        fd = os.open(query, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW,
                     0o600, dir_fd=directory)
        created = True
        with os.fdopen(fd, "wb") as out:
            out.write(json.dumps(request, sort_keys=True).encode() + b"\n")
        deadline = time.monotonic() + 5
        while True:
            require(time.monotonic() < deadline, "ten_receipt_missing")
            try:
                before = os.stat(reply, dir_fd=directory, follow_symlinks=False)
                break
            except FileNotFoundError:
                time.sleep(0.05)
        limit = 8 * 1024 * 1024
        require(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid()
                and before.st_nlink == 1 and not before.st_mode & 0o077
                and 0 < before.st_size <= limit, "ten_mailbox")
        def identity(s):
            return (s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_size,
                    s.st_nlink,s.st_mtime_ns,s.st_ctime_ns)
        fd = os.open(reply, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        with os.fdopen(fd, "rb") as inp:
            require(identity(os.fstat(fd)) == identity(before), "ten_mailbox")
            data = inp.read(limit + 1)
            require(len(data) == before.st_size and identity(os.fstat(fd)) == identity(before)
                    and identity(os.stat(reply, dir_fd=directory, follow_symlinks=False))
                    == identity(before), "ten_mailbox")
        return data
    finally:
        try:
            if created:
                os.unlink(query, dir_fd=directory)
        finally:
            os.close(directory)


def ten_signature(policy, report, signature):
    import base64
    key = policy["publicKey"].encode("ascii")
    sig = base64.b64decode(signature, validate=True)
    require(len(sig) == 384 and len(key) < 2048, "ten_signature")
    message = ("Moonpool/v2/" + digest(policy) + "/" + digest(report)).encode("ascii")
    # Pass anonymous descriptors. No caller filenames, shell, key search or
    # inherited OpenSSL configuration. Missing verifier is a hard failure.
    with tempfile.TemporaryFile() as public, tempfile.TemporaryFile() as signed:
        public.write(key)
        signed.write(sig)
        public.seek(0)
        signed.seek(0)
        result = subprocess.run(
            ["/usr/bin/openssl", "dgst", "-sha256", "-verify", "/dev/fd/" + str(public.fileno()),
             "-signature", "/dev/fd/" + str(signed.fileno())], input=message,
            pass_fds=(public.fileno(), signed.fileno()), timeout=3,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            env={"OPENSSL_CONF":"/dev/null","PATH":"/usr/bin:/bin"})
    require(result.returncode == 0, "ten_signature")


def ten_members():
    result = {}
    for tool,pin in TEN_TOOLS.items():
        files = {}
        for member,sha in pin["members"].items():
            path = pin["target"]
            if tool == "az":
                path = member[1:]
            if tool == "tailscale" and member.endswith("/tailscaled"):
                path += "d"
            if tool == "vercel":
                path = {"launcher":pin["command"], "node":"/opt/moonpool/bin/node",
                        "package/bin/vercel":"/opt/moonpool/bin/node_modules/@vercel/vc-native-linux-x64/bin/vercel"}[member]
            require(path not in files, "ten_collision")
            files[path] = sha
        result[tool] = files
    return result


def ten_validate_build(policy, report, request):
    import posixpath
    require(set(policy) == {"publicKey","profile","org","base","volume","dependencies","supplement",
                            "boundary","reviewedInstructions","layout"}
            and policy["profile"] == TEN_LOCK and policy["org"] == request["org"]
            and digest(policy["base"]) == digest(request["base"])
            and policy["volume"] == report["seal"]["volume"]
            and policy["reviewedInstructions"] == [TEN_TREE,TEN_SYSTEM], "ten_wrong_build")
    records = dict(report["system"], **report["reference"]["entries"])
    missing = {p for p,r in records.items() if r["kind"] == "f" and not r.get("sha256")}
    require(set(policy["supplement"]) == missing, "ten_system_hashes")
    hashes = {p:r.get("sha256") or policy["supplement"][p]
              for p,r in records.items() if r["kind"] == "f"}
    links = {p:r["link"] for p,r in records.items() if r["kind"] == "s"}
    members = ten_members()
    deps = policy["dependencies"]
    require(set(deps) == set(members), "ten_dependencies")
    for name,files in members.items():
        require(isinstance(deps[name], dict) and deps[name], "ten_dependencies")
        for group in (files,deps[name]):
            for path,sha in group.items():
                if path == "/usr/bin/az" or path == "/opt/az" or path.startswith("/opt/az/"):
                    require(name == "az" and (path in members["az"] or path.endswith(".so")),
                            "azure_scope")
                require(re.fullmatch(r"/(?:[a-zA-Z0-9_@.+-]+/)*[a-zA-Z0-9_@.+-]+", path)
                        and posixpath.normpath(path) == path and path not in links
                        and path.startswith(("/usr/","/opt/","/lib/","/lib64/"))
                        and hashes.setdefault(path,sha) == sha, "ten_dependency_path")
    azure = {path:sha for path,sha in deps["az"].items()
             if path.startswith("/opt/az/") and (path.endswith(".so") or path == "/opt/az/bin/python3.14")}
    require(digest(azure) == "fb2e1c56764d52933478e1498a8c84e5634c7b5bb82857728d89c782db11a1af", "ten_azure_importers")
    for path,sha in TEN_LIBRARIES.items():
        require(hashes.get(path) == sha, "ten_library")
    require(all(re.fullmatch("[0-9a-f]{64}",sha) for sha in hashes.values()), "ten_hash")
    layout = policy["layout"]
    require(set(layout) == set(hashes) - set(records), "ten_install_members")
    for path,attrs in layout.items():
        require(isinstance(attrs,dict) and attrs.get("mode") in ("0644","0755")
                and digest(attrs) == digest(dict(mode=attrs["mode"],kind="f",uid=0,gid=0,links=1))
                and all("/".join(path.split("/")[:i]) not in links and
                        "/".join(path.split("/")[:i]) not in hashes
                        for i in range(2,len(path.split("/")))), "ten_install_path")
    for name,files in members.items():
        for path in files:
            if path in layout and not path.endswith(".py"):
                require(layout[path]["mode"] == "0755", "ten_executable")
    # Resolve link text virtually. Never ask the host to follow guest links.
    def resolve(path):
        for _ in range(16):
            parts = path.split("/")
            for i in range(1,len(parts)):
                prefix = "/".join(parts[:i+1])
                if prefix in links:
                    path = posixpath.normpath(posixpath.join(posixpath.dirname(prefix),
                                                            links[prefix],*parts[i+1:]))
                    break
            else:
                require(path in hashes, "ten_target")
                return path
        raise SafeError("ten_link_loop")
    require(resolve("/usr/bin/sh") == "/usr/bin/dash", "ten_shell")
    selections = {}
    for name,pin in TEN_TOOLS.items():
        search = [directory + "/" + name for directory in TEN_PATH.split(":")]
        first = next(p for p in search if p in hashes or p in links)
        require(first == pin["command"] and resolve(first) == pin["target"], "ten_selection")
        selections[name] = dict(searched=search[:search.index(first)+1], executable=resolve(first),
                                sha256=hashes[pin["target"]], dependencies=deps[name])
    require(resolve("/home/sprite/.codex/packages/app-server-daemon/current/bin/codex")
            == TEN_TOOLS["codex"]["target"], "ten_managed_route")
    phase = request["stage"]
    target = request["target"]
    boundary = policy["boundary"]
    require(re.fullmatch("[0-9a-f]{64}",boundary), "ten_boundary")
    # Authenticated independent measurements, distinct from catalog metadata.
    # Inclusion and exclusion, enforcement and observations remain the
    # independent builder's responsibility. Never infer these from guest flags.
    expected = dict(azureTree=AZURE_TREE, files=hashes, links=links, layout=layout, directories=sorted(p for p,r in records.items()
                    if r["kind"] == "d"), selections=selections, protectedBy=boundary,
                    operation=digest(request), target=target, stage=phase,
                    marker=dict(owner=1001, mode="0600", links=1, kind="f",
                                sha256=hashlib.sha256((request["base"]["marker"]+"\n").encode()).hexdigest()),
                    unexpected=[], shadowed=[], writable=[], unreviewed=[], missing=[])
    require(digest(report["observations"]) == digest(expected), "ten_observations")


def ten_authority(request):
    require(TEN_APPROVALS, "ten_independent_proof_required")
    started = time.monotonic()
    require(type(request["nonce"]) is str and re.fullmatch("[0-9a-f]{64}",request["nonce"]), "ten_nonce")
    raw = ten_collect(request)
    require(type(raw) is bytes and len(raw) <= 8*1024*1024, "ten_receipt")
    envelope = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json,
                          parse_constant=lambda _: require(False,"ten_nonfinite"))
    require(set(envelope) == {"policy","report","signature"}, "ten_envelope")
    policy, report = envelope["policy"], envelope["report"]
    require(digest(policy) in TEN_APPROVALS, "ten_issuer")
    ten_signature(policy,report,envelope["signature"])
    require(digest(report["request"]) == digest(request), "ten_replay")
    ten_validate_build(policy,report,request)
    require(time.monotonic() - started < 10, "ten_expired")
    return report


# Separate trust domain. Only reviewed Air build policy digests belong here.
FRESH_POLICIES = frozenset()


def fresh_build(p, request):
    ident = p["_fresh"]["inventory"]
    require(p["_fresh"]["mode"]=="fresh-fork" and FRESH_POLICIES and re.fullmatch("[0-9a-f]{64}",ident), "fresh_unconfigured")
    envelope = private_json(root / ("build-" + ident + ".json"))
    require(set(envelope) == {"policy","report","signature"} and digest(envelope) == ident
            and digest(envelope["policy"]) in FRESH_POLICIES, "fresh_inventory")
    policy, report = envelope["policy"], envelope["report"]
    ten_signature(policy,report,envelope["signature"])
    validate_fresh_inventory(policy,report,request)
    return report


def validate_fresh_inventory(policy,report,request):
    expiry=report["request"]["validUntil"]
    build = dict(validUntil=expiry,stage="fresh-build-v1", profile=TEN_LOCK, image=TEN_IMAGE, manifest=TEN_MANIFEST,
                 org=request["org"], base=request["base"], target=request["base"]["id"])
    require(digest(report["request"]) == digest(build) and type(report["issued"]) is int
            and type(expiry) is int and report["issued"] <= time.time() < expiry, "fresh_build_expired")
    ten_validate_build(policy,report,build)


# Read-only child collector. Send names and a one-use challenge, never pins,
# expected hashes, private signing data or source. Only return measurements.
FRESH_SCAN = r"""
import os, stat, hashlib, json, sys
RULE="/etc/sudoers.d/sprite"
RULE_HASH="6ee5efafb8b4086eaab2f1735064beac43e5a6b4201943c3595e69565c94805e"
RULE_READ='''
import os,stat,hashlib,json
assert os.geteuid()==0
d=os.open("/",os.O_DIRECTORY)
for name in ("etc","sudoers.d"):
    d=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_DIRECTORY,dir_fd=d)
    s=os.fstat(d)
    assert s.st_uid==0 and not s.st_mode&0o022
f=os.open("sprite",os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=d)
s=os.fstat(f)
assert stat.S_ISREG(s.st_mode) and s.st_mode&0o7777==0o440 and s.st_uid==s.st_gid==0 and s.st_nlink==1 and s.st_size==228
b=os.read(f,229)
assert len(b)==228 and not os.read(f,1)
def identity(s):
    return [s.st_dev,s.st_ino,s.st_mode,s.st_nlink,s.st_size,s.st_uid,s.st_gid,s.st_mtime_ns,s.st_ctime_ns]
assert identity(s)==identity(os.fstat(f))==identity(os.stat("sprite",dir_fd=d,follow_symlinks=False))
print(json.dumps([identity(s),hashlib.sha256(b).hexdigest()]))
'''
def protected(snapshot):
    import subprocess
    x=subprocess.run(["/usr/bin/sudo","-n","--","/usr/bin/python3.14","-IBS","-c",RULE_READ],
                     cwd="/",env={"PATH":"/usr/bin:/bin"},stdin=subprocess.DEVNULL,
                     stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=8,check=True)
    if json.loads(x.stdout)!=[list(snapshot),RULE_HASH]:
        raise ValueError()
    return RULE_HASH

def scan(root,q):
    def check(ok):
        if not ok:
            raise ValueError()
    def stable(s):
        return (s.st_dev,s.st_ino,s.st_mode,s.st_nlink,s.st_size,s.st_uid,s.st_gid,s.st_mtime_ns,s.st_ctime_ns)
    def parent(path):
        fd=os.dup(root)
        try:
            for part in path.split("/")[1:-1]:
                check(part not in ("",".",".."))
                nxt=os.open(part,os.O_DIRECTORY|os.O_NOFOLLOW|os.O_RDONLY,dir_fd=fd)
                os.close(fd)
                fd=nxt
            return fd
        except:
            os.close(fd)
            raise
    def siblings(paths):
        # Re-open each parent on the second pass. Bound descriptor usage
        # independently of the total number of files in the tree.
        from itertools import groupby
        for _,group in groupby(paths,key=os.path.dirname):
            first=next(group)
            fd=parent(first)
            try:
                yield first,os.dup(fd)
                for path in group:
                    yield path,os.dup(fd)
            finally:
                os.close(fd)
    result={}
    ids={}
    snapshots={}
    for path,d in siblings(q["paths"]):
        name=path.split("/")[-1]
        try:
            s=os.stat(name,dir_fd=d,follow_symlinks=False)
            expected=q.get("types",{}).get(path)
            if expected:
                check({"d":stat.S_ISDIR,"f":stat.S_ISREG,"s":stat.S_ISLNK}[expected](s.st_mode))
            ids[path]=(s.st_dev,s.st_ino)
            snapshots[path]=stable(s)
            rec=dict(uid=s.st_uid,gid=s.st_gid,mode="%04o"%stat.S_IMODE(s.st_mode))
            if stat.S_ISLNK(s.st_mode):
                check(s.st_nlink==1)
                rec.update(kind="s",link=os.readlink(name,dir_fd=d))
            elif stat.S_ISDIR(s.st_mode):
                rec.update(kind="d")
                if path in q["list"]:
                    fd=os.open(name,os.O_DIRECTORY|os.O_NOFOLLOW|os.O_RDONLY,dir_fd=d)
                    try:
                        check(stable(os.fstat(fd))==stable(s))
                        rec["members"]=hashlib.sha256(json.dumps(sorted(os.listdir(fd))).encode()).hexdigest()
                    finally:
                        os.close(fd)
            else:
                check(stat.S_ISREG(s.st_mode) and s.st_nlink==q["counts"].get(path,1))
                rec.update(kind="f")
                if path==RULE:
                    rec["sha256"]=protected(stable(s))
                elif path not in q["metadata"] and path not in q["aliases"]:
                    check(s.st_size<=536870912)
                    fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=d)
                    try:
                        check(stable(os.fstat(fd))==stable(s))
                        h=hashlib.sha256()
                        left=s.st_size
                        while left:
                            b=os.read(fd,min(left,1048576))
                            check(b)
                            left-=len(b)
                            h.update(b)
                        check(not os.read(fd,1) and stable(os.fstat(fd))==stable(s))
                        rec["sha256"]=h.hexdigest()
                    finally:
                        os.close(fd)
            result[path]=rec
        finally:
            os.close(d)
    for path,ref in q["aliases"].items():
        check(ids[path]==ids[ref] and snapshots[path]==snapshots[ref])
        result[path]["sha256"]=result[ref]["sha256"]
    for path,d in siblings(snapshots):
        s=snapshots[path]
        try:
            check(stable(os.stat(path.split("/")[-1],dir_fd=d,follow_symlinks=False))==s)
        finally:
            os.close(d)
    return result

def azure_index(root):
    # Discover names and types before opening any package data. Never
    # resolve an archive link in the host filesystem.
    flags=os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW
    kinds={}
    def visit(d,name,path,depth):
        if depth>64 or len(kinds)>=30129 or path in kinds:
            raise ValueError()
        s=os.stat(name,dir_fd=d,follow_symlinks=False)
        if stat.S_ISREG(s.st_mode):
            kinds[path]="f"
        elif stat.S_ISLNK(s.st_mode):
            kinds[path]="s"
        elif stat.S_ISDIR(s.st_mode):
            kinds[path]="d"
            fd=os.open(name,flags,dir_fd=d)
            try:
                if not os.path.samestat(s,os.fstat(fd)):
                    raise ValueError()
                with os.scandir(fd) as entries:
                    for entry in entries:
                        visit(fd,entry.name,path+"/"+entry.name,depth+1)
            finally:
                os.close(fd)
        else:
            raise ValueError()
    opt=os.open("opt",flags,dir_fd=root)
    try:
        visit(opt,"az","/opt/az",0)
    finally:
        os.close(opt)
    usr=os.open("usr",flags,dir_fd=root)
    try:
        bindir=os.open("bin",flags,dir_fd=usr)
        try:
            visit(bindir,"az","/usr/bin/az",0)
        finally:
            os.close(bindir)
    finally:
        os.close(usr)
    if hashlib.sha256(json.dumps(kinds,sort_keys=True).encode()).hexdigest()!="4da1f362d464fa7ca1b556c8ced7548dece7e97d98372a13fac61c6b82e02c39":
        raise ValueError()
    return kinds


def measure_layout(root,q):
    kinds=azure_index(root)
    dirs={p for p,k in kinds.items() if k=="d"}
    paths=set(q["paths"])
    rows=scan(root,dict(q,paths=sorted(paths|set(kinds)),list=dirs|set(q["list"]),types=kinds))
    tree={p:rows[p] for p in kinds}
    return {p:rows[p] for p in paths}, hashlib.sha256(json.dumps(tree,sort_keys=True).encode()).hexdigest()


if __name__=="__main__":
    import shutil
    q=json.load(sys.stdin)
    def mounts():
        with open("/proc/self/mountinfo","rb") as inp:
            rows=inp.read(1048577)
        if not rows or len(rows)>1048576:
            raise ValueError()
        for row in rows.splitlines():
            mount=row.split()[4].decode()
            if mount.startswith("/opt/az/") or (mount!="/" and any(
                    p==mount or p.startswith(mount+"/") for p in q["paths"])):
                raise ValueError()
        return rows
    start=mounts()
    if os.environ.get("HOME")!="/home/sprite" or os.getuid()!=1001:
        raise ValueError()
    paths={k:shutil.which(k,path=q["path"]) for k in q["tools"]}
    if any(os.path.lexists(p) for p in q["absent"]):
        raise ValueError()
    fd=os.open("/",os.O_DIRECTORY|os.O_RDONLY)
    try:
        files,tree=measure_layout(fd,q)
    finally:
        os.close(fd)
    if mounts()!=start:
        raise ValueError()
    print(json.dumps(dict(binding=q["binding"],files=files,commands=paths,azureTree=tree)))
"""


def fresh_argument():
    # Keep the exec request short. Only controller-owned source is encoded.
    import base64,zlib
    blob=base64.b64encode(zlib.compress(FRESH_SCAN.encode()))
    return "import base64,zlib;exec(zlib.decompress(base64.b64decode("+repr(blob)+")))"


def fresh_exchange(p,q):
    code,data=_run_managed(cli(p,"exec","--no-port-forward","--stdin","--",
                               "/usr/bin/python3.14","-IBS","-c",fresh_argument()),
                           timeout=90,input_data=json.dumps(q).encode())
    require(code==0 and len(data)<=8388608,"fresh_observation")
    return json.loads(data,object_pairs_hook=unique_json)


def fresh_expected(report,stage,child,seed=None):
    obs=report["observations"]
    records=dict(report["system"],**report["reference"]["entries"])
    records.update(obs["layout"])
    files={}
    aliases={}
    for path,r in records.items():
        rec={k:r[k] for k in ("uid","gid","mode","kind")}
        if r["kind"]=="s":
            rec["link"]=r["link"]
        elif r["kind"] in ("f","h"):
            if r["kind"]=="h":
                aliases[path]="/"+r["link"].lstrip("/")
            rec.update(kind="f",sha256=obs["files"][aliases.get(path,path)])
        else:
            require(r["kind"]=="d","fresh_type")
        files[path]=rec
    home="/home/sprite"
    def local(name,mode,kind="f",value=None):
        entry=dict(uid=1001,gid=1001,kind=kind,mode=mode)
        if value is not None:
            entry["sha256"]=hashlib.sha256(value.encode()).hexdigest()
        files[home+"/"+name]=entry
    local(".clean-base","0600",value=report["seal"]["marker"]+"\n")
    metadata=[]
    if stage=="seed":
        local("project","0700","d")
        local(".sprites-two","0700","d")
        local(".sprites-two/id","0600",value=child+"\n")
        for name in ("identity","identity.pub"):
            local(".sprites-two/"+name,"0600")
            metadata.append(home+"/.sprites-two/"+name)
    if seed:
        require(re.fullmatch(op_key,seed))
        local(".sprites-two/"+seed,"0700","d")
        local(".sprites-two/"+seed+"/result","0600",value="success\n")
    for path,r in files.items():
        if seed and path==home+"/project":
            continue  # Git checks the populated tree separately.
        if path=="/usr/lib/cargo/bin/coreutils" or r["kind"]=="d" and any(path==d or path.startswith(d+"/")
                                   for d in report["reference"]["complete_subtrees"]):
            r["members"]=digest(sorted(os.path.basename(k) for k in files if os.path.dirname(k)==path))
    counts={}
    for alias,target in aliases.items():
        counts[target]=counts.get(target,1)+1
    for alias,target in aliases.items():
        counts[alias]=counts[target]
    return files,aliases,counts,metadata


def fresh_compare(p,request,report):
    f=p["_fresh"]
    require(request["stage"] in ("child","seed") and f["child"]==p["id"]
            and request["volume"]==f["volume"] and request["revision"] in (None,f["revision"]),
            "fresh_subject")
    require(f["org"]==p["org"] and f["destination"]==p["name"] and f["workspace"]==p["workspace"]
            and f["plan"]==p["onboarding"], "fresh_binding")
    require(private_json(root/("fresh-child-"+digest([p["org"],p["id"]])))==f,"fresh_binding")
    require(private_json(root/("fresh-volume-"+digest([p["org"],f["volume"]])))==f,"fresh_volume")
    files,aliases,counts,metadata=fresh_expected(report,request["stage"],p["id"],p.get("_verifiedSeed"))
    q=dict(paths=sorted(files),aliases=aliases,counts=counts,metadata=metadata,
           list=[k for k,v in files.items() if "members" in v],tools=sorted(TEN_TOOLS),
           path=TEN_PATH,binding=digest([request,f]),absent=["/var/lib/tailscale/tailscaled.state"])
    started=time.monotonic()
    actual=fresh_exchange(p,q)
    require(time.monotonic()-started<90,"fresh_expired")
    expected=dict(binding=q["binding"],files=files,azureTree=AZURE_TREE,commands={k:v["command"] for k,v in TEN_TOOLS.items()})
    require(digest(actual)==digest(expected),"fresh_child_drift")


def fresh_claim(name,value):
    path=root/name
    try:
        with path.open("x",encoding="utf8") as out:
            os.fchmod(out.fileno(),0o600)
            json.dump(value,out)
            out.flush()
            os.fsync(out.fileno())
    except OSError:
        raise SafeError("fresh_reconcile")


def ten_check(p, stage, meta=None, revision=None):
    """Validate authenticated observations, never a caller-supplied ready bit."""
    require(stage in ("plan", "fork", "child", "seed", "transfer"), "ten_stage")
    require((meta is None) == (stage == "plan"), "ten_control_required")
    parent = stage in ("plan", "fork")
    base = p.get("base" if parent else "_templateBase")
    require(base and not p.get("tailscale"), "ten_separate_template_required")
    dest = p["destination"]
    _validate_fork_local(dict(p, base=base))
    if parent:
        require((base["id"], base["name"]) == (p["id"], p["name"]), "ten_parent")
    else:
        require(p["name"] == dest and p["id"] != base["id"], "ten_child")
    if stage in ("seed", "transfer"):
        require(isinstance(revision, str) and re.fullmatch(oid, revision), "ten_revision")
    request = dict(profile=TEN_LOCK, image=TEN_IMAGE, manifest=TEN_MANIFEST,
                   stage=stage, nonce=secrets.token_hex(32), org=p["org"], base=base,
                   destination=dest, workspace=p["workspace"], target=p["id"], revision=revision)
    if meta is not None:
        require(default_settings(meta) and (meta.get("config") or {}).get("image_url") == TEN_IMAGE
                and meta.get("backend") == "sprites_2" and meta.get("id") == p["id"]
                and meta.get("organization") == p["org"] and meta.get("name") == p["name"]
                and not {"error", "errors"}.intersection(meta), "ten_image_or_identity")
        if parent:
            require(meta.get("rootfs_volume_id"), "ten_parent")
            full = base_reference(p, meta)
        else:
            full = p.get("_templateCheckpoint")
            if "_providerFork" in p:
                source=dict(p,base=base,name=base["name"],id=base["id"])
                live=info(source)
                checkpoint(source,live)
                meta=reconcile_origin(source,live,meta,p["_providerFork"],full)
            origin = meta.get("fork_origin") or {}
            require(origin.get("source_compute_ref") == base["id"] and
                    origin.get("checkpoint_id") == full and full, "ten_origin")
        require(isinstance(meta.get("rootfs_volume_id"), str) and meta["rootfs_volume_id"].strip(),
                "ten_volume")
        request.update(volume=meta["rootfs_volume_id"], checkpoint=full, control=digest(meta))
    binding = digest(request)
    fresh = "_fresh" in p
    require(not fresh or stage != "transfer","fresh_first_only")
    report = fresh_build(p,request) if fresh else ten_authority(request)
    now = time.time()
    require(fresh or type(report.get("issued")) is int and 0 <= now - report["issued"] < 30
            and digest(report.get("request")) == binding, "ten_stale_or_unbound")
    validate_report(report,request,stage,base,parent,fresh,meta)
    if fresh and not parent:
        fresh_compare(p,request,report)
    limit=report["request"]["validUntil"] if fresh else report["issued"]+30
    require(report["issued"] <= time.time() < limit, "ten_expired")
    return TEN_LOCK


def validate_report(report,request,stage,base,parent,fresh,meta):
    # Absolute route traces, link text, exact owners/modes, hashes, sizes,
    # startup instructions and package membership from the final overlay.
    require(digest(report.get("reference")) == TEN_TREE and digest(report.get("system")) == TEN_SYSTEM
            and report.get("boundary") == ("owner-build-only" if fresh else "external-readonly-through-operation")
            and report.get("home") == "/home/sprite" and report.get("path") == TEN_PATH
            and report.get("extras") == [] and report.get("violations") == []
            and report.get("checks") == ["sealed-parent", "exclusive", "stable-no-follow",
                "no-unexpected-mounts-or-hardlinks", "no-shadowing", "no-credentials",
                "no-startup-injection", "instructions-reviewed", "no-listeners",
                "marker-exact-0600-single", "clean-environment", "protected-helpers",
                "fresh-child-key" if not fresh and stage in ("seed","transfer") else "no-inherited-keys"],
            "ten_unsafe_or_incomplete")
    # A separate candidate seal ties the actual volume to the exact short
    # checkpoint, including planning when no control-plane read is allowed.
    import base64
    seal = report["seal"]
    vol = seal["volume"]
    require(isinstance(vol, str) and vol and vol.isprintable() and vol.strip() == vol, "ten_seal")
    cp = "cp:" + base64.urlsafe_b64encode(vol.encode()).decode().rstrip("=") + ":" + base["checkpoint"]
    require(seal == dict(volume=vol, checkpoint=cp, parent=base["id"], marker=base["marker"],
                         profile=TEN_LOCK, scope="separate-template-only")
            and (meta is None or request["checkpoint"] == cp)
            and (parent or (request["volume"] != vol and request["target"] != base["id"])),
            "ten_seal")
    aliases={p:"/"+r["link"] for p,r in report["system"].items() if r["kind"]=="h"}
    counts={}
    for target in aliases.values():
        counts[target]=counts.get(target,1)+1
    for p,target in aliases.items():
        counts[p]=counts[target]
    expected_paths = set(report["reference"]["entries"]) | set(report["system"])
    observations = report["stability"]
    require(set(observations) == expected_paths, "ten_incomplete_tree")
    for path in expected_paths:
        record = report["reference"]["entries"].get(path) or report["system"][path]
        samples = observations[path]
        stat = samples["before"]
        require(set(samples) == {"before", "descriptor", "after"}
                and all(digest(v) == digest(stat) for v in samples.values())
                and set(stat) == {"device", "inode", "links", "mtime_ns", "ctime_ns",
                                  "size", "uid", "gid", "mode", "kind"}
                and all(type(stat[k]) is int and stat[k] >= 0 for k in
                        ("device","inode","links","mtime_ns","ctime_ns","size"))
                and stat["inode"] and stat["links"] and type(stat["uid"]) is int and type(stat["gid"]) is int
                and (record["kind"] == "d" or stat["links"] == counts.get(path,1))
                and all(stat[k] == record[k] for k in ("uid","gid","mode","kind"))
                and (record["kind"] != "f" or stat["size"] == record.get("bytes", record.get("size"))),
                "ten_unstable_path")
        if path in aliases:
            require(digest(dict(stat,kind="f"))==digest(observations[aliases[path]]["before"]),
                    "ten_alias_identity")
    measured = report.get("tools")
    require(isinstance(measured, dict) and set(measured) == set(TEN_TOOLS), "ten_inventory")
    for name, pin in TEN_TOOLS.items():
        installed = report["system"].get(pin["target"])
        if installed is None:
            installed = dict(kind="f", mode="0755", uid=0, gid=0)
        # New routes are regular, root-owned and independently sealed.
        # Stock uid 1001 is acceptable only behind the same external boundary.
        attrs = {key:installed[key] for key in ("kind","mode","uid","gid")}
        expected = dict(pin, file=dict(attrs, links=1), probe=dict(
                            command=pin["command"], resolved=pin["target"], exit=0,
                            environment="clean-non-login", writes=[], downloads=[]),
                        closure="sealed-and-reviewed",
                        stable="fd-and-path", privilege="owner-build-only" if fresh else "guest-immutable")
        require(digest(measured[name]) == digest(expected), "ten_verify_" + name)
    require(set(report) == {"issued","request","reference","system","boundary","home","seal","stability","observations",
                            "path","extras","violations","checks","tools"}, "ten_schema")


def ten_gate(p, stage, meta=None, revision=None):
    try:
        return ten_check(p, stage, meta, revision)
    except SafeError as exc:
        raise SafeError(exc.code)
    except Exception:
        raise SafeError("ten_incomplete")


def ten_blockers(code):
    return [code] + [k + " " + v["version"] + " · " + v["check"]
                     for k,v in TEN_TOOLS.items()]


def ten_readiness(p=None):
    try:
        if p is None:
            raise SafeError("ten_select_template")
        require(ten_gate(p, "plan") == TEN_LOCK, "ten_incomplete")
        return ["Ten tools verified for planning. Repeat at fork and checkout."]
    except SafeError as exc:
        return ten_blockers(exc.code)


def ten_shell():
    return ('set -eu\ntest "$HOME" = /home/sprite\nexport PATH=' + TEN_PATH + '\n' +
            ''.join('test "$(command -v ' + name + ')" = ' + pin["command"] + '\n'
                    for name,pin in TEN_TOOLS.items()))


def provision(p, row, path, base_info=None):
    _validate_fork_local(p)
    try:
        require(ten_gate(p, "plan") == TEN_LOCK)
    except SafeError as exc:
        raise PreFlightError(exc.code)
    if base_info is None:
        try:
            x = info(p)
        except Exception:
            raise PreFlightError("identity_mismatch")
    else:
        x = base_info
    base = p["base"]
    try:
        current = base_reference(p, x)
    except Exception:
        raise PreFlightError("preflight_failed")
    try:
        checkpoint(p, x)
    except Exception:
        raise PreFlightError("checkpoint_unverified")
    try:
        require(ten_gate(p, "fork", x) == TEN_LOCK)
    except SafeError as exc:
        raise PreFlightError(exc.code)
    row["templateCheckpoint"] = current
    row["templateProfile"] = TEN_LOCK
    if "_fresh" in p:
        f=p["_fresh"]
        require(re.fullmatch(op_key,f["plan"]) and re.fullmatch(oid,f["revision"])
                and f["plan"]==row["plan"]==p["onboarding"] and f["revision"]==row["revision"]
                and f["destination"]==p["destination"] and f["workspace"]==p["workspace"]
                and f["org"]==p["org"],"fresh_plan")
        fresh_claim("fresh-fork-"+f["plan"],f)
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
    if "ref" in out["sprite"]:
        observed = scoped_read(dict(p,name=p["destination"]), "")
        child_id = observed["id"]
        live = info(dict(p,name=p["destination"],id=child_id))
        require(live["ref"]==observed["ref"])
        reconcile_origin(p,x,live,out,current)
        row["providerFork"]=out
    require(
        isinstance(child_id, str)
        and re.fullmatch(slug, child_id)
        and child_id != p["id"],
        "fork_uncertain",
    )
    return resume(p,row,path,base,current,p.get("_fresh"),child_id)


def resume(p,row,path,base,current,f,child_id):
    child = dict(p, name=p["destination"], id=child_id)
    row["child"] = child["id"]
    save(path, row)
    created = info(child)
    require(
        default_settings(created),
        "fork_uncertain",
    )
    if "providerFork" in row:
        created=reconcile_origin(p,info(p),created,row["providerFork"],current)
    origin = created.get("fork_origin")
    require(isinstance(origin, dict) and origin, "fork_origin_missing")
    origin_cp = origin.get("checkpoint_id")
    src_ref = origin.get("source_compute_ref")
    valid_refs = {
        p["org"] + "/" + p["name"],
        p["id"],
    }
    require(
        isinstance(origin_cp, str)
        and origin_cp in (base["checkpoint"], "cp:" + base["checkpoint"], current)
        and isinstance(src_ref, str)
        and src_ref in valid_refs,
        "fork_uncertain",
    )
    child.update(_templateBase=base, _templateCheckpoint=current)
    if "_fresh" in p:
        require(not any(child_id in (r.get("id"),r.get("child")) and r.get("org")==p["org"]
                        and r.get("key")!=row["key"] for r in records()), "fresh_reuse")
        scope=dict(f,child=child_id,volume=created["rootfs_volume_id"],fork=row["key"])
        fresh_claim("fresh-child-"+digest([p["org"],child_id]),scope)
        fresh_claim("fresh-volume-"+digest([p["org"],scope["volume"]]),scope)
        row["freshScope"]=child["_fresh"]=scope
    require(ten_gate(child, "child", created) == TEN_LOCK)
    measured_vendor = (created.get("config") or {}).get("image_url") == TEN_IMAGE
    listener_check = ""
    if created.get("services"):
        listener_check = (
            'test -r /proc/net/tcp && test -r /proc/net/tcp6 || exit 1\n'
            "awk '$2 ~ /:1F90$/ && $4 == \"0A\" {exit 1}' /proc/net/tcp /proc/net/tcp6\n"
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
        "test -f .clean-base && test ! -L .clean-base || exit 1\n"
        'test "$(stat -c %u .clean-base 2>/dev/null || stat -f %u .clean-base)" = "$(id -u)"\n'
        'test "$(stat -c %a:%h .clean-base 2>/dev/null || stat -f %Lp:%l .clean-base)" = 600:1\n'
        "printf '%s\\n' " + shlex.quote(base["marker"]) + " | cmp -s - .clean-base\n"
        + "for name in .ssh " + ("" if measured_vendor else ".codex ") + ".git-credentials .fly .config/gh .sprites-two .azure .supabase .aws .netrc .npmrc .config/gcloud .config/supabase .railway .vercel .env; do\n"
        '  test ! -e "$name"; test ! -L "$name"\n'
        "done\n"
        "if test -e /var/lib/tailscale || test -L /var/lib/tailscale; then\n"
        "  test ! -L /var/lib/tailscale; test -d /var/lib/tailscale; test -r /var/lib/tailscale; test -x /var/lib/tailscale\n"
        "  test ! -e /var/lib/tailscale/tailscaled.state; test ! -L /var/lib/tailscale/tailscaled.state\n"
        "fi\n"
        + listener_check
        + "git --version\n"
        'scratch=$(mktemp -d /tmp/moonpool.XXXXXXXXXX) || exit 1\n'
        'trap \'rm -rf -- "$scratch"\' EXIT\n'
        'HOME="$scratch" CODEX_HOME="$scratch" TMPDIR="$scratch" codex --version\n'
        'rm -rf -- "$scratch"; trap - EXIT\n'
        "command -v ssh-keygen\n"
        + ts_precheck
        + "mkdir .sprites-two\n"
        + "printf '%s\\n' "
        + shlex.quote(child["id"])
        + " >.sprites-two/id\n"
        + "ssh-keygen -q -t ed25519 -N '' -f .sprites-two/identity\n"
        + "mkdir -p project\n"
        + "cd project\n"
        + ("chmod 600 \"$HOME/.sprites-two/identity.pub\"\n" if "_fresh" in p else "git init -q\n")
    )
    # The guarded exception is scoped to the exact measured child.
    if measured_vendor:
        script = ten_shell() + script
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
    require(ten_gate(p, "transfer", info(p), b["tip"]) == TEN_LOCK)
    code = execute(p, ten_shell() + script, data)
    if code == 43:
        return "failed"
    require(code == 0, "transfer_uncertain")
    return "success"


# Return a small vocabulary through the existing exit-status channel. Never
# relay agent prose, even when a guest deliberately emits credentials.
claims = {51: "done", 52: "findings", 53: "blocked", 54: "needs_review"}


def finish_agent(row, code):
    if code in claims:
        row["claim"] = claims[code]
        return "success"
    if code == 42:
        return "failed"
    raise SafeError("job_uncertain")


setup_kinds = ("seed", "install", "start")


def setup_job(p, row, data):
    revision, port = row["revision"], row["port"]
    require(re.fullmatch(oid, revision) and type(port) is int and 1024 <= port <= 65535)
    require(re.fullmatch(op_key, row["key"]))
    script = 'set -eu\n'
    if row["kind"] == "seed":
        require(data and len(data) <= MAX_BUNDLE_BYTES)
        if "_fresh" in p:
            script += ('test ! -L "$HOME/project" && test -z "$(ls -A)" || exit 43\n'
                       'git init -q --template=\n')
        script += (
            'test ! -L "$HOME/project" && test -d .git && test ! -L .git || exit 43\n'
            'test "$(ls -A)" = .git || exit 43\n'
            'test -z "$(git for-each-ref)" && test ! -e .git/shallow || exit 43\n'
            'git unpack-objects -q\n'
            'git cat-file -e ' + revision + '^{commit}\n'
            'echo ' + revision + ' >.git/shallow\n'
            'git -c core.hooksPath=/dev/null checkout --detach ' + revision + '\n'
        )
    else:
        script += 'test "$(git rev-parse HEAD)" = ' + revision + ' || exit 43\n'
        if row["kind"] == "install":
            script += ('test ! -e node_modules && test ! -L node_modules || exit 43\n'
                       'npm ci --no-audit --no-fund ' +
                       ('--ignore-scripts=false' if row["hooks"] else '--ignore-scripts') + '\n')
        else:
            script += """python3 -IB - <<'PY'
import os, socket, subprocess, time
from pathlib import Path
port = """ + str(port) + """
with socket.socket() as probe:
    probe.bind(("127.0.0.1", port))
with (Path.home()/".sprites-two"/"vite.pid").open("x") as marker:
    app = subprocess.Popen(["node", "node_modules/vite/bin/vite.js", "--host",
        "127.0.0.1", "--port", str(port), "--strictPort"], start_new_session=True,
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    marker.write(str(app.pid))
for _ in range(60):
    if app.poll() is not None:
        raise SystemExit(42)
    with socket.socket() as probe:
        if probe.connect_ex(("127.0.0.1", port)) == 0:
            break
    time.sleep(0.25)
else:
    raise SystemExit(1)
PY
"""
    wrapped = (
        target(p) + 'umask 077\ndir="$HOME/.sprites-two/' + row["key"] + '"\n'
        'mkdir "$dir"\nset +e\n(\n' + script + '\n) >/dev/null 2>&1\n'
        'code=$?\nset -e\nresult=failed\nif test "$code" = 0; then result=success; fi\n'
        'echo "$result" >"$dir/tmp"\nmv "$dir/tmp" "$dir/result"\n'
        'test "$result" = success || exit 42\n'
    )
    if row["kind"] == "seed":
        require(ten_gate(p, "seed", info(p), revision) == TEN_LOCK)
        if "_fresh" in p:
            f=p["_fresh"]
            require(f["plan"]==row["plan"]==p["onboarding"] and f["workspace"]==p["workspace"]
                    and f["destination"]==p["name"] and f["org"]==p["org"],"fresh_plan")
            fresh_claim("fresh-seed-"+digest([p["org"],p["id"]]),f)
        wrapped = ten_shell() + wrapped
    code = execute(p, wrapped, data)
    require(code in (0, 42, 43), "setup_uncertain")
    return "success" if code == 0 else "failed"


def job(p, row, prompt=None):
    kind = row["kind"]
    require(isinstance(row.get("key"), str) and re.fullmatch(op_key, row["key"]), "journal_invalid")
    action = {
        "review": """codex exec --sandbox read-only -o "$dir/report.md" 'Review this repository and save no changes'""",
        "build": """codex exec --sandbox workspace-write -o "$dir/report.md" 'Implement the instructions in TASK.md and run tests'""",
        "check": "git fsck --no-progress",
    }[kind]
    precheck = "test -f TASK.md || exit 43\n" if kind == "build" else ""
    if prompt is not None:
        sandbox = {"review": "read-only", "build": "workspace-write"}[kind]
        precheck = ""
        action = 'codex exec --sandbox ' + sandbox + ' -o "$dir/report.md" -'
    if row.get("revision"):
        require(re.fullmatch(oid, row["revision"]), "invalid_revision")
        precheck += 'test "$(git rev-parse HEAD)" = ' + row["revision"] + ' || exit 43\n'
    q_key = shlex.quote(row["key"])
    script = (
        target(p)
        + "umask 077\n"
        + precheck
        + 'dir="$HOME/.sprites-two/"'
        + q_key
        + "\n"
        + 'mkdir "$dir"\n'
    )
    if prompt is not None:
        script += (
            "code=42\nif " + action + " >/dev/null 2>&1; then\n"
            'case "$(tail -n 1 "$dir/report.md")" in\n'
            'DONE) code=51;; FINDINGS) code=52;; BLOCKED) code=53;; *) code=54;; esac\n'
            'fi\necho "$code" >"$dir/tmp"\nmv "$dir/tmp" "$dir/result"\nexit "$code"\n'
        )
        code = execute(p, script, prompt)
        return "failed" if code == 43 else finish_agent(row, code)
    script += (
        "result=failed\n"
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
    if row.get("ticket") and row["kind"] in ("review", "build"):
        script = (
            target(p) + 'code=$(cat "$HOME/.sprites-two/"' + q_key + '"/result")\n'
            'case "$code" in 42|51|52|53|54) exit "$code";; *) exit 1;; esac'
        )
        return finish_agent(row, execute(p, script))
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
        row = private_json(path)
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
                row = private_json(path)
                if row.get("state") == "running":
                    row["state"] = "unknown"
            else:
                with lease_path.open("a", encoding="utf-8") as lease:
                    if not locked(lease):
                        row = private_json(path)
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


def supervise(p, row, path, probe, lease=None, transfer_data=None, prompt=None):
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
            state = job(p, row, prompt) if prompt is not None else job(p, row)
        elif kind in setup_kinds and row.get("plan"):
            state = setup_job(p, row, transfer_data)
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


def workspace_pin(ws, path):
    require(isinstance(path, str) and path.startswith("/") and Path(path).is_dir(),
            "workspace_unavailable")
    st = Path(path).stat()
    return dict(workspace=ws, localPath=path, device=st.st_dev, inode=st.st_ino,
                controller=controller)


def unique_json(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "config_invalid")
    return result


def private_json(path):
    st = path.lstat()
    require(path.is_file() and not path.is_symlink() and st.st_uid == os.getuid()
            and st.st_nlink == 1 and not st.st_mode & 0o077, "root_permissions")
    data = json.loads(path.read_text("utf-8"), object_pairs_hook=unique_json)
    if path.name in ("config.json", "controller.json"):
        require(data.get("controllerProfile", "default") == controller, "foreign_profile")
    return data


def open_gate():
    fd = os.open(root / "gate", os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW |
                 os.O_NONBLOCK | os.O_CREAT, 0o600)
    stream = os.fdopen(fd, "a")
    st = os.fstat(fd)
    if not (stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid()
            and st.st_nlink == 1 and not st.st_mode & 0o077):
        stream.close()
        raise SafeError("root_permissions")
    return stream


def reserve(check_only=False):
    # Every caller holds the profile gate. Charge attempts even on observer failure.
    config = private_json(root / "config.json")
    limit = config.get("dailyOperations", 6)
    require(type(limit) is int and 0 <= limit <= 1000, "invalid_limit")
    path = root / "operations.json"
    now = int(time.time())
    stamps = private_json(path)["attempts"] if os.path.lexists(path) else []
    require(isinstance(stamps, list) and all(type(t) is int and 0 <= t <= now
            for t in stamps), "invalid_accounting")
    stamps = [t for t in stamps if now - t < 86400]
    require(len(stamps) < limit, "operation_limit")
    if not check_only:
        save(path, dict(attempts=stamps + [now]))


def launch(p, action, active, gate, transfer_data=None, grant=None, prompt=None):
    if action == "fork":
        require(ten_gate(p, "plan") == TEN_LOCK)
    if action in ("seed", "transfer"):
        revision = (grant or {}).get("revision") if action == "seed" else p.get("bundle", {}).get("tip")
        require(revision, "ten_revision")
        require(ten_gate(p, action, info(p), revision) == TEN_LOCK)
    probe = action.startswith("recover-")
    if probe:
        try:
            row = next(
                r
                for r in active
                if "recover-" + r["key"] == action
                and r["kind"] in jobs + setup_kinds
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
        if grant:
            row.update(grant)
    reserve()
    lease = (root / row["key"]).open("a", encoding="utf-8")
    try:
        require(not locked(lease), "action_blocked")
        row["state"] = "running"
        row.pop("ended", None)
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
                    supervise(p, row, path, probe, lease, transfer_data, prompt)
            finally:
                os._exit(0)
        try:
            os.waitpid(pid, 0)
        except ChildProcessError:
            pass
    finally:
        lease.close()
    return row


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
    require(not {"_templateBase","_templateCheckpoint","_fresh","_providerFork","_verifiedSeed"}.intersection(p), "config_invalid")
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
        linked = [r for r in forks if r.get("linked")]
        require(len(linked) <= 1, "journal_invalid")
        if forks:
            r = linked[0] if linked else forks[0]
            require(r["workspace"] == workspace and r["id"] == p["id"], "config_invalid")
            if r.get("linked"):
                child_id = r.get("child")
                require(
                    isinstance(child_id, str) and re.fullmatch(slug, child_id),
                    "journal_invalid",
                )
                require((p["org"], child_id) not in seen_ids, "config_invalid")
                p.update(name=r["destination"], id=child_id)
                if r.get("templateProfile") == TEN_LOCK:
                    p.update(_templateBase=p["base"], _templateCheckpoint=r["templateCheckpoint"])
                if "providerFork" in r:
                    p["_providerFork"]=r["providerFork"]
                if "freshScope" in r:
                    p["_fresh"]=r["freshScope"]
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
    for opt in ("ended", "checkpoint", "child", "claim"):
        if opt in r and r[opt] is not None:
            out[opt] = r[opt]
    return out


def network_hints(p):
    path = root / ("network-" + digest([p["org"], p["id"]]) + ".json")
    if not path.exists():
        return []
    try:
        stage = private_json(path)["stage"]
        if stage == "preview":
            return ["Private preview last configured · traffic and sleep unknown"]
        if stage in ("conflict", "uncertain"):
            return ["Private network change uncertain · check with owner"]
    except Exception:
        return ["Private network record unreadable"]
    return ["Private device configured or pending · check daemon activity"]


def bot_call(cfg, bot, policy, req, p, rows, active, options, gate, decision=None, revision=None):
    global fly
    require("base" not in p and all(
        policy.get(k) == p[k] for k in ("workspace", "org", "name", "id")
    ), "target_changed")
    action = req["action"]
    ticket = req.get("ticket")
    key = req.get("job")
    require((ticket is None) != (key is None), "invalid_request")
    if ticket is not None:
        require(isinstance(ticket, str) and re.fullmatch(slug, ticket), "invalid_ticket")
    else:
        require(isinstance(key, str) and re.fullmatch(op_key, key), "invalid_job")
    matches = [
        r for r in rows if r.get("bot") == bot and
        (r["key"] == key if key else r.get("ticket") == ticket)
    ]
    require(len(matches) <= 1, "journal_invalid")
    row = matches[0] if matches else None
    if row:
        require(all(row.get(k) == p[k] for k in ("workspace", "org", "name", "id")),
                "target_changed")
        require(row["kind"] in jobs and row["state"] in
                ("running", "unknown", "success", "failed"), "journal_invalid")
    if action == "submit":
        kind = req.get("mode")
        task = req.get("task")
        require(ticket and kind in jobs and isinstance(task, str) and
                len(task) <= 4000 and "\x00" not in task and
                (task == "" if kind == "check" else task.strip()), "invalid_task")
        fingerprint = digest([kind, task])
        if row:
            require(row.get("requestHash") == fingerprint, "ticket_used")
        else:
            require(policy.get("approveSpend") is True and
                    policy.get("tickets", {}).get(ticket) == kind, "not_approved")
            require(kind in options, "action_blocked")
            prompt = None
            if kind != "check":
                prompt = (
                    "Work only in this project, in the foreground. No external writes, "
                    "credentials, services or background processes. If approval or input "
                    "is needed, stop and report BLOCKED. Give a private report without "
                    "secrets. End with exactly one line DONE, FINDINGS or BLOCKED.\n"
                    + ("Read-only review. " if kind == "review" else "Workspace edit. ")
                    + task
                ).encode("utf-8")
            fly = binary(cfg.get("fly"))
            grant = dict(bot=bot, ticket=ticket, requestHash=fingerprint)
            if decision:
                grant.update(plan=decision, revision=revision)
            row = launch(p, kind, active, gate, grant=grant, prompt=prompt)
    elif action == "recover":
        require(key and row, "job_missing")
        require(policy.get("approveSpend") is True and
                policy.get("allowRecovery") is True, "not_approved")
        probe = "recover-" + key
        require(probe in options, "action_blocked")
        fly = binary(cfg.get("fly"))
        row = launch(p, probe, active, gate)
    else:
        require(action == "status" and row, "job_missing")
    result = dict(job=row["key"], mode=row["kind"], state=row["state"])
    if row.get("claim") in tuple(claims.values()):
        result["agentClaim"] = row["claim"]
    return result



def reconcile_origin(parent, base, child, response, full):
    """Join a provider ref to a separate immutable-ID read before normalizing."""
    h = response["sprite"]
    dest = parent["destination"]
    cp = parent["base"]["checkpoint"]
    require(response["sprite_name"] == dest and response["checkpoint"] == cp
            and base_reference(parent, base) == full and base["rootfs_volume_id"]
            and all(child[k] and child[k] == h[k] for k in (
                "ref","rootfs_volume_id","org_id","name","organization","created_at_ms",
                "fork_root_compute_id","fork_origin","config"))
            and child["name"] == dest and child["organization"] == parent["org"]
            and child["org_id"] == base["org_id"] and child["config"] == base["config"]
            and child["id"] != parent["id"] and re.fullmatch(slug,child["id"])
            and h.get("id",child["id"]) == child["id"]
            and child["rootfs_volume_id"] != base["rootfs_volume_id"]
            and base["ref"] and child["ref"] != base["ref"]
            and base["fork_depth"] == 0 and child["fork_depth"] == 1
            and child["fork_root_compute_id"] == base["fork_root_compute_id"]
            and child["fork_origin"] == dict(source_compute_ref=base["ref"],checkpoint_id=cp)
            and default_settings(child), "origin_changed")
    return dict(child,fork_origin=dict(source_compute_ref=base["id"],checkpoint_id=full))


def checkout_clean(p, revision):
    require(re.fullmatch(oid,revision))
    script = target(p) + """
test ! -L "$HOME/project" && test ! -L .git && test -d .git || exit 1
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_OPTIONAL_LOCKS=0 GIT_NO_LAZY_FETCH=1
git_read() { /usr/bin/git -c core.hooksPath=/dev/null -c core.fsmonitor=false "$@"; }
test "$(git_read rev-parse HEAD)" = """ + revision + """
test "$(git_read rev-parse --is-shallow-repository)" = true
if git_read symbolic-ref -q HEAD; then exit 1; fi
remotes=$(git_read remote)
test -z "$remotes"
changes=$(git_read status --porcelain=v1 --untracked-files=all --ignored)
test -z "$changes"
"""
    require(execute(p,script)==0, "checkout_changed")


def reviewed(req, link):
    global root, controller, env, fly, FRESH_POLICIES
    ws = req["workspace"]
    controller = link["profile"]
    require(re.fullmatch("[a-z][a-z0-9-]{0,31}",controller) and controller!="default")
    root = root.parent / ("sprites-two-"+controller)
    require(root.resolve(strict=True)==root and root.stat().st_uid==os.getuid()
            and not root.stat().st_mode & 0o077)
    env = build_env()
    for other in root.parent.glob("sprites-two*/config.json"):
        if other.parent != root:
            other_cfg=json.loads(other.read_text(),object_pairs_hook=unique_json)
            require(not any(q.get("workspace")==ws for q in other_cfg["projects"]), "mapping_conflict")
    with open_gate() as gate:
        require(not locked(gate),"busy")
        cfg = private_json(root/"config.json")
        v = private_json(root/"policy.json")
        rows = sorted(records(),key=lambda r:r["key"])
        require(digest([cfg,v,rows])==link["binding"] and len(rows)==2
                and private_json(root/("approval-"+v["answer"]))==v,"mapping_changed")
        pin = v["pin"]
        path = pin["localPath"]
        require(str(Path(path).resolve(strict=True))==path
                and dict(workspace_pin(ws,path),host="local",instance=pin["instance"])==pin)
        p = select(cfg,ws,rows)
        f = p["_fresh"]
        seed, = [r for r in rows if r["kind"]=="seed"]
        fork, = [r for r in rows if r["kind"]=="fork"]
        rev = v["revision"]
        require(all(r["state"]=="success" and r["workspace"]==ws and r["revision"]==rev
                    and r["plan"]==digest(v)[:32] for r in rows)
                and fork["linked"] and fork["key"]==f["fork"]
                and seed["id"]==fork["child"]==p["id"] and p["org"]==v["org"]
                and p["name"]==v["destination"] and f["inventory"]==v["inventory"]
                and private_json(root/("fresh-seed-"+digest([p["org"],p["id"]])))==f)
        result = dict(title=v["repo"],state="Linked",at=0,revision=digest(link),rows=[],
                      options=[],existing=True,hints=[p["org"]+"/"+p["name"]+" · "+rev[:12]])
        if req["action"]=="local":
            return result
        require(req["action"]=="verify" and req.get("revision")==digest(link)
                and req.get("localPath")==path,"review_required")
        inventory=json.loads(run([link["orca"],"worktree","list","--limit","500",
                                  "--environment","local","--json"]))["result"]
        matches=[r for r in inventory["worktrees"] if r["path"]==path or r["id"]==ws]
        require(not inventory["truncated"] and len(matches)==1 and matches[0]["instanceId"]==pin["instance"]
                and matches[0]["hostId"]=="local" and matches[0]["isArchived"] is False
                and matches[0]["path"]==path and matches[0]["id"]==ws,"workspace_changed")
        fly=binary(cfg["fly"])
        FRESH_POLICIES=frozenset([v["authority"]])
        base=p["_templateBase"]
        parent=dict(p,base=base,id=base["id"],name=base["name"])
        b=info(parent)
        checkpoint(parent,b)
        child=reconcile_origin(parent,b,info(p),link["response"],p["_templateCheckpoint"])
        p["_verifiedSeed"]=seed["key"]
        require(ten_gate(p,"seed",child,rev)==TEN_LOCK)
        checkout_clean(p,rev)
        result.update(state="Source ready",at=int(time.time()*1000))
        result["hints"] += ["Clean checkout · 10 tools matched the signed inventory",
                            "Reused the linked Sprite and checkout. App setup and private preview are optional."]
        return result


def main(req, bot=None):
    global root,controller,env,fly,FRESH_POLICIES
    os.umask(0o077)
    index = root.parent/"moonpool-reviewed.json"
    if bot is None and controller=="default" and os.path.lexists(index):
        link = private_json(index).get(req.get("workspace"))
        if link:
            previous = root, controller, env, globals().get("fly"), FRESH_POLICIES
            try:
                return reviewed(req,link)
            except Exception as exc:
                code = exc.code if isinstance(exc,SafeError) else "verification_unavailable"
                hint = ("Review local changes and the pinned revision. Nothing was reset."
                        if code=="checkout_changed" else
                        "Check the workspace, Fly access and reviewed record before retrying.")
                return dict(existing=True,title="Moonpool",state="Needs review",at=0,
                            hints=[code,hint],rows=[],options=[],revision="")
            finally:
                root,controller,env,fly,FRESH_POLICIES = previous
    require(req.get("action")!="verify","review_required")
    if bot is None and req.get("action") in ("local", "onboard") and not os.path.lexists(root / "config.json"):
        return dict(title="Set up Moonpool", state="Setup needed", revision="", at=0,
                    options=[], rows=[], hints=["Pair a controller before reserving a workspace."])
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    for path in (root, root / "config.json"):
        require(
            path.exists()
            and not path.is_symlink()
            and path.stat().st_uid == os.getuid()
            and not path.stat().st_mode & 0o077,
            "root_permissions",
        )
    require(isinstance(req, dict), "invalid_request")
    ws = req.get("workspace")
    action = req.get("action")
    require(isinstance(action, str) and bool(action), "invalid_request")
    with open_gate() as gate:
        fcntl.flock(gate, fcntl.LOCK_EX)
        cfg = private_json(root / "config.json")
        rows = records()
        if bot is None and action == "onboard":
            require(isinstance(ws, str) and ws and isinstance(cfg.get("projects"), list))
            require(not any(q.get("workspace") == ws for q in cfg["projects"]), "already_linked")
            pin = workspace_pin(ws, req.get("localPath"))
            slot = "ws-" + digest([controller, ws])[:16]
            path = root / (slot + ".json")
            if not os.path.lexists(path):
                save(path, pin)
            require(not path.is_symlink() and private_json(path) == pin, "workspace_changed")
            return dict(title="Project onboarding", state="unknown", revision="", at=0,
                        options=[], rows=[], hints=["Local slot " + slot,
                        "Ask the paired controller bot for a plan. Confirm the workspace before applying."] + ten_readiness())
        if bot is not None:
            policy = cfg.get("moonpool", {}).get(bot)
            require(isinstance(policy, dict), "bot_disabled")
            ws = policy.get("workspace")
        if bot is None and action == "local" and not any(q.get("workspace") == ws for q in cfg["projects"]):
            return dict(title="Link this workspace", state="Unlinked", revision="", at=0,
                        options=[], rows=[], hints=["Reserve a local slot to start a plan."])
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
        if p.get("onboarding") and "base" in p:
            options = []
        if "base" not in p and bundle_ok and "_fresh" not in p:
            options.append("transfer")
        if "_fresh" in p and not any(r.get("kind")=="seed" and r.get("state")=="success"
                and r.get("plan")==p["onboarding"] and r.get("id")==p["id"] for r in rows):
            options=[]
        options += [
            "recover-" + r["key"]
            for r in active
            if r["kind"] in jobs + setup_kinds and r["state"] == "unknown"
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
        if bot is not None:
            result = bot_call(cfg, bot, policy, req, p, rows, active, options, gate)
            if action == "status":
                owned = live_owned_pids(rows)
                gate.close()
                try:
                    result["clientHints"] = clients(p, owned)
                except Exception:
                    result["clientHints"] = ["Local clients unknown"]
                result["clientHints"] += network_hints(p)
                result["otherOpen"] = sum(r["key"] != result["job"] for r in active)
            return result
        if action != "local":
            fly = binary(cfg.get("fly"))
        if action not in ("local", "observe"):
            require(action in options, "action_blocked")
            require(req.get("revision") == revision, "revision_mismatch")
            transfer_data = None
            if action == "fork":
                require(not p.get("onboarding"), "controller_only")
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
        with open_gate() as gate:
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
    if "base" in p:
        obs["hints"] += ten_readiness(p)
    obs["hints"] += network_hints(p)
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
