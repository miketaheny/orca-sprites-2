"""Fixed Sprite-side program streamed by onboarding.py. No standalone entry point."""
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import time


def need(condition):
    if not condition:
        raise ValueError()


def onboard(request):
    os.umask(0o077)
    action = request["action"]
    home = Path.home()
    os.chdir(home)
    area = home / ".sprites-two"
    need(area.is_dir() and not area.is_symlink())
    need(area.stat().st_uid == os.getuid() and not area.stat().st_mode & 0o077)
    marker = area / "id"
    need(not marker.is_symlink() and marker.read_text().strip() == request["id"])
    lock = (area / "network.lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    directory = area / "network"
    binding = directory / "binding"
    state = directory / "tailscaled.state"
    sock = directory / "tailscaled.sock"
    hostname = request["hostname"]
    port = request["port"]
    cli = ["tailscale", "--socket=" + str(sock)]
    node_file = directory / "node"
    mapping = directory / "preview"
    private = dict(stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def run(*args, check=True):
        return subprocess.run(cli + list(args), **private, stdout=subprocess.PIPE,
                              check=check, timeout=12).stdout

    def status():
        return json.loads(run("status", "--json", "--peers=false", check=False))

    if action == "enroll":
        for path in ("/var/lib/tailscale", "/run/tailscale"):
            if os.path.lexists(path):
                return dict(stage="system-device")
    if not os.path.lexists(directory):
        need(action == "enroll" and request["fresh"] and not request.get("node"))
        # Never adopt an existing system daemon or an inherited state directory.
        directory.mkdir(mode=0o700)
        binding.write_text(request["binding"])
    need(directory.is_dir() and not directory.is_symlink())
    need(directory.stat().st_uid == os.getuid() and not directory.stat().st_mode & 0o077)
    for path in (binding, state, sock, node_file, mapping):
        need(not path.is_symlink())
    need(binding.read_text() == request["binding"])
    if request.get("node"):
        need(node_file.read_text() == request["node"])
    if node_file.exists():
        need(state.is_file())
    if not os.path.lexists(sock):
        if action == "inspect":
            return dict(stage="resume")
        need(action == "enroll")
        daemon = subprocess.Popen([
            "tailscaled", "--tun=userspace-networking", "--socket=" + str(sock),
            "--state=" + str(state), "--statedir=" + str(directory),
            "--no-logs-no-support",
        ], **private, stdout=subprocess.DEVNULL, start_new_session=True, cwd=directory)
        for _ in range(50):
            need(daemon.poll() is None)
            if sock.exists():
                break
            time.sleep(0.1)
    need(stat.S_ISSOCK(sock.stat().st_mode) and sock.stat().st_uid == os.getuid())
    current = status()
    backend = current.get("BackendState")
    url = None
    if action == "enroll" and not request["fresh"]:
        origin = json.loads(run("debug", "prefs"))["ControlURL"].rstrip("/")
        need(origin in ("https://controlplane.tailscale.com", "https://login.tailscale.com"))
    if action == "enroll" and backend in ("NeedsLogin", "Stopped"):
        if backend == "Stopped":
            need(node_file.exists() and current["Self"]["ID"] == node_file.read_text())
            run("up", "--timeout=4s", check=False)
        else:
            need(not node_file.exists())
            output = run("up", "--hostname=" + hostname, "--accept-routes=false",
                         "--accept-dns=false", "--shields-up", "--timeout=4s",
                         "--json", check=False)
            urls = re.findall(rb'"AuthURL"\s*:\s*"(https://login\.tailscale\.com/a/[a-zA-Z0-9_-]+)"', output)
            if urls:
                url = urls[-1].decode("ascii")
        current = status()
        backend = current.get("BackendState")
    if backend == "NeedsLogin":
        return dict(stage="sign-in", url=(current.get("AuthURL") or url) if action == "enroll" else None)
    if backend == "NeedsMachineAuth":
        return dict(stage="approval")
    if backend == "Stopped" and action == "inspect":
        return dict(stage="resume")
    if backend != "Running":
        return dict(stage="offline")
    me = current["Self"]
    node = me["ID"]
    need(isinstance(node, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", node))
    need(me["HostName"] == hostname and state.is_file())
    if node_file.exists():
        need(node_file.read_text() == node)
    else:
        need(action in ("enroll", "inspect"))
        node_file.write_text(node)
    dns = me.get("DNSName", "").rstrip(".")
    if action in ("allow-inbound", "preview") and dns != hostname + "." + request["domain"]:
        return dict(stage="dns")
    prefs = json.loads(run("debug", "prefs"))
    shields = prefs["ShieldsUp"]
    need(type(shields) is bool)
    config = json.loads(run("serve", "status", "--json"))
    target = "http://127.0.0.1:" + str(port)
    expected = {
        "TCP": {"443": {"HTTPS": True}},
        "Web": {dns + ":443": {"Handlers": {"/": {"Proxy": target}}}},
    }
    owner = request["binding"] + "/" + str(port)
    ours = mapping.is_file() and mapping.read_text() == owner
    empty = config == {}
    serving = ours and config == expected
    if action == "preview":
        need(request.get("node") == node and not shields and dns.startswith(hostname + "."))
        need(serving or (empty and not mapping.exists()))
        if not serving:
            # Only IPv4 loopback may listen on the chosen port. Reject IPv6,
            # wildcard binds, missing procfs and ambiguous listeners.
            listeners = []
            for table in ("/proc/net/tcp", "/proc/net/tcp6"):
                for line in Path(table).read_text().splitlines()[1:]:
                    fields = line.split()
                    addr, raw_port = fields[1].split(":")
                    if int(raw_port, 16) == port and fields[3] == "0A":
                        listeners.append(addr)
            if listeners != ["0100007F"]:
                return dict(stage="listener")
            run("serve", "--bg", "--https=443", target)
            need(json.loads(run("serve", "status", "--json")) == expected)
            mapping.write_text(owner)
            serving = True
    elif action == "stop":
        need(request.get("node") == node)
        if not empty:
            need(serving)
            run("serve", "--https=443", "off")
            need(json.loads(run("serve", "status", "--json")) == {})
            serving = False
            empty = True
        if ours:
            mapping.unlink()
    elif action in ("allow-inbound", "shield", "down"):
        need(request.get("node") == node and empty and not mapping.exists())
        if action == "down":
            run("down")
            return dict(stage="offline", node=node)
        run("set", "--shields-up=" + ("false" if action == "allow-inbound" else "true"))
        shields = json.loads(run("debug", "prefs"))["ShieldsUp"]
        need(shields is (action == "shield"))
    stage = ("preview" if serving else "conflict" if not empty or mapping.exists()
             else "shielded" if shields else "inbound")
    return dict(stage=stage, node=node, dns=dns, shielded=shields)
