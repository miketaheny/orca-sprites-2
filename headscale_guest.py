"""Single-project device enrollment. Stream the request over stdin, never argv."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time


def need(ok):
    if not ok:
        raise ValueError()


def private(path, kind):
    s = path.lstat()
    need(kind(s.st_mode) and s.st_uid == os.getuid() and not s.st_mode & 0o077)
    if kind is stat.S_ISREG:
        need(s.st_nlink == 1)


def write_once(path, text):
    with path.open("x") as out:
        out.write(text)
        out.flush()
        os.fsync(out.fileno())


def trusted_tools(files):
    tools = {}
    for name in ("tailscale", "tailscaled"):
        path = Path("/opt/moonpool/bin") / name
        s = path.lstat()
        need(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022)
        need(hashlib.sha256(path.read_bytes()).hexdigest() == files[name])
        tools[name] = str(path)
    return tools


def settings(prefs, req):
    need(prefs["ControlURL"].rstrip("/") == req["origin"] and
         prefs["Hostname"] == req["hostname"] and prefs["ShieldsUp"] is True and
         prefs["CorpDNS"] is False and prefs["RouteAll"] is False and
         not any(prefs.get(k) for k in ("RunSSH", "RunWebClient", "AdvertiseRoutes",
                                        "ExitNodeID", "ExitNodeIP", "AllowSingleHostsOverride")))


def classify(current, req):
    state = current["BackendState"]
    me = current.get("Self") or {}
    node = me.get("ID")
    if state == "NeedsLogin" and not node and not req.get("node"):
        return "pending"
    if state == "Running":
        need(isinstance(node, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", node))
        need(not req.get("node") or req["node"] == node)
        need(me["HostName"] == req["hostname"] and me.get("Tags") == [req["tag"]])
        need(me["DNSName"].rstrip(".") == req["hostname"] + "." + req["suffix"])
        return "verified"
    return "review"


def join(cli, req):
    key = req["key"]
    need(re.fullmatch("hskey-auth-[A-Za-z0-9_-]{20,200}", key))
    args = cli + ["up", "--login-server=" + req["origin"], "--auth-key=file:/dev/stdin",
                  "--advertise-tags=" + req["tag"], "--hostname=" + req["hostname"],
                  "--accept-routes=false", "--accept-dns=false", "--shields-up", "--timeout=15s"]
    subprocess.run(args, input=key.encode("ascii"), stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, check=True, timeout=20)


def apply(req):
    os.umask(0o077)
    home = Path.home()
    area = home / ".sprites-two"
    need(home == Path("/home/sprite"))
    private(area, stat.S_ISDIR)
    private(area / "id", stat.S_ISREG)
    need((area / "id").read_text().strip() == req["id"])
    for path in ("/var/lib/tailscale", "/run/tailscale"):
        need(not os.path.lexists(path))
    lock = os.open(area / "network.lock", os.O_NOFOLLOW | os.O_APPEND | os.O_WRONLY | os.O_CREAT, 0o600)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    tools = trusted_tools(req["files"])
    d = area / "network"
    sock, state, binding, node = [d / n for n in ("tailscaled.sock", "tailscaled.state", "binding", "node")]
    fresh = req["phase"] == "prepare" and req["fresh"]
    if fresh:
        d.mkdir(mode=0o700)
        write_once(binding, req["binding"])
    private(d, stat.S_ISDIR)
    private(binding, stat.S_ISREG)
    need(binding.read_text() == req["binding"] and not os.path.lexists(d / "preview"))
    if not req["fresh"] or os.path.lexists(state):
        private(state, stat.S_ISREG)
    if req["phase"] == "prepare" and req["joining"]:
        need(not os.path.lexists(d / "oauth-attempt"))
    if os.path.lexists(node):
        private(node, stat.S_ISREG)
        need(not req.get("key") and req.get("node") == node.read_text().strip())
    elif req.get("node"):
        raise ValueError()
    flags = ["--tun=userspace-networking", "--socket=" + str(sock), "--state=" + str(state),
             "--statedir=" + str(d), "--no-logs-no-support"]
    if fresh:
        daemon = subprocess.Popen([tools["tailscaled"], *flags], cwd=d, start_new_session=True,
                                  stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            need(daemon.poll() is None)
            if sock.exists():
                break
            time.sleep(.1)
    need(stat.S_ISSOCK(sock.lstat().st_mode) and sock.lstat().st_uid == os.getuid())
    owners = []
    for proc in Path("/proc").glob("[0-9]*"):
        try:
            if (proc / "comm").read_text().strip() != "tailscaled":
                continue
            need((proc / "exe").samefile(tools["tailscaled"]))
            need((proc / "cmdline").read_bytes().split(b"\0")[1:-1] == [x.encode() for x in flags])
            owners.append(proc.name + "-" + (proc / "stat").read_text().split()[21])
        except FileNotFoundError:
            continue
    need(len(owners) == 1)
    generation = owners[0] + "-" + str(sock.stat().st_ino)
    cli = [tools["tailscale"], flags[1]]

    def read(*args):
        res = subprocess.run(cli + list(args), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, timeout=6)
        need(res.returncode == 0 or args[0] == "status")
        return json.loads(res.stdout)

    def observe():
        current = read("status", "--json", "--peers=false")
        result = classify(current, req)
        if result == "pending" and req["fresh"]:
            need(not (current.get("Self") or {}).get("ID"))
        else:
            settings(read("debug", "prefs"), req)
        if result == "verified":
            need(read("serve", "status", "--json") == {})
            private(state, stat.S_ISREG)
            ident = current["Self"]["ID"]
            if not node.exists():
                write_once(node, ident)
            return dict(stage="verified", node=ident)
        return dict(stage=result, generation=generation)

    result = observe()
    if req["phase"] == "join":
        need(result["stage"] == "pending" and generation == req["generation"])
        write_once(d / "oauth-attempt", req["binding"])
        join(cli, req)
        result = observe()
    return result


if __name__ == "__main__":
    try:
        os.environ.clear()
        os.environ.update(HOME="/home/sprite", PATH="/opt/moonpool/bin:/usr/local/bin:/usr/bin:/bin")
        print(json.dumps(apply(json.load(sys.stdin))))
    except Exception:
        sys.exit("Device state unconfirmed.")
