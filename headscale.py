"""Owner-only Headscale enrollment. No plugin, bot or background entrypoint."""
import datetime
import http.client
import json
import os
from pathlib import Path
import re
import runpy
import secrets
import ssl
import subprocess
import sys
import time
import urllib.parse

HERE = Path(__file__).resolve().parent
owner = runpy.run_path(str(HERE / "onboarding.py"))
rt = owner["rt"]
BUILD = "86fed2d94b0829bbc88f307788ba1fea097f5101"
TOKEN = "/api/v2/oauth/token"
KEYS = "/api/v2/tailnet/-/keys"
TTL = 120
SAFE = {"PATH": "/usr/bin:/bin", "HOME": str(Path.home())}


def need(ok):
    if not ok:
        raise ValueError()


def dns(name):
    labels = name.split(".")
    need(len(labels) >= 2 and len(name) <= 253 and not labels[-1].isdigit())
    need(all(re.fullmatch("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels))


def origin(value):
    need(isinstance(value, str) and re.fullmatch(r"https://[a-z0-9.-]+(?::[1-9][0-9]{0,4})?/?", value))
    url = urllib.parse.urlsplit(value)
    dns(url.hostname)
    need(not any(url.hostname == d or url.hostname.endswith("." + d)
                 for d in ("tailscale.com", "ts.net", "tailscale.io")))
    return "https://" + url.hostname + (":" + str(url.port) if url.port not in (443, None) else "")


def call(args):
    return subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, timeout=12, env=SAFE, check=True).stdout


def decode(raw):
    return json.loads(raw, object_pairs_hook=rt.unique_json)


def air(plan):
    ts = str(Path.home() / ".local/bin/tailscale")
    prefs = decode(call([ts, "debug", "prefs"]))
    status = decode(call([ts, "status", "--json"]))
    check_air(plan, prefs, status)


def check_air(plan, prefs, status):
    need(origin(plan["origin"]) == plan["origin"] == origin(prefs["ControlURL"]))
    need(plan["api"] == plan["origin"] + "/api/v2")
    dns(plan["suffix"])
    need(status["BackendState"] == "Running" and status["Self"]["Online"] is True)
    uid = str(status["Self"]["UserID"])
    user = status["User"][uid]
    need(uid == plan["user"] == str(user["ID"]) and uid.isdigit() and int(uid) > 0)
    need(plan["login"] and user["LoginName"] == plan["login"])
    need(status["MagicDNSSuffix"] == status["CurrentTailnet"]["MagicDNSSuffix"] == plan["suffix"])
    if plan["action"] == "join":
        need(not any(p.get("HostName", "").lower() == plan["hostname"] for p in status["Peer"].values()))


def approval():
    path = rt.root / "device-approval.json"
    signers = rt.root.parent / "moonpool-owner-signers"
    sig = rt.root / "device-approval.sig"
    for f in (path, signers, sig):
        owner["private"](f.lstat())
    raw = path.read_bytes()
    subprocess.run(["/usr/bin/ssh-keygen", "-Y", "verify", "-f", str(signers), "-I", "moonpool-owner",
                    "-n", "moonpool-headscale-v1", "-s", str(sig)], input=raw, check=True,
                   env=SAFE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
    plan = decode(raw)
    need(set(plan) == set("action profile workspace binding org name id revision user login origin api "
                          "suffix hostname tag client nonce expires".split()))
    need(re.fullmatch(rt.oid, plan["revision"]) and re.fullmatch("[0-9a-f]{64}", plan["binding"]))
    need(all(re.fullmatch(rt.slug, plan[k]) for k in ("org", "name", "id")))
    need(plan["action"] in ("inspect", "join") and plan["profile"] == rt.controller != "default")
    need(re.fullmatch(rt.op_key, plan["nonce"]) and type(plan["expires"]) is int
         and time.time() < plan["expires"] <= time.time() + 900)
    need(re.fullmatch(r"tag:[a-z][a-z0-9-]{0,62}", plan["tag"]))
    need(re.fullmatch(r"[A-Za-z0-9_-]{4,64}", plan["client"]))
    need(re.fullmatch(rt.slug, plan["hostname"]) and not plan["hostname"].endswith("-"))
    return plan


def request(server, path, body=None, token=None):
    need(origin(server) == server and path in ("/version", TOKEN, KEYS))
    need((token is not None) == (path == KEYS) and (body is None) == (path == "/version"))
    url = urllib.parse.urlsplit(server)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.load_default_certs()
    conn = http.client.HTTPSConnection(url.hostname, url.port, context=ctx, timeout=10)
    headers = {"Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded" if path == TOKEN else "application/json"
    if token is not None:
        headers["Authorization"] = "Bearer " + token
    try:
        conn.request("GET" if body is None else "POST", path, body, headers)
        response = conn.getresponse()
        need(response.status == 200 and not response.getheader("Location"))
        need(response.getheader("Content-Type", "").split(";")[0] == "application/json")
        data = response.read(65537)
        need(len(data) <= 65536)
        return decode(data)
    finally:
        conn.close()


def keychain(plan):
    account = plan["user"] + "/" + plan["client"] + "/" + plan["tag"]
    service = "Moonpool Headscale " + origin(plan["origin"])
    value = call(["/usr/bin/security", "find-generic-password", "-s", service, "-a", account,
                  "-w", str(Path.home() / "Library/Keychains/login.keychain-db")])
    return value.decode("ascii").rstrip("\n")


def key_expiry(value):
    # Go emits RFC3339Nano. Python 3.9 only accepts three or six fractional
    # digits. Truncate sub-microseconds so the lifetime is never extended.
    match = re.fullmatch(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(?:Z|\+00:00)", value)
    need(match)
    fraction = (match[2] or "").ljust(6, "0")[:6]
    return datetime.datetime.fromisoformat(match[1] + "." + fraction + "+00:00")


def mint(plan):
    server, tag = plan["origin"], plan["tag"]
    air(plan)
    need(request(server, "/version")["commit"] == BUILD)
    credential = keychain(plan)
    need(re.fullmatch("hskey-client-" + re.escape(plan["client"]) + "-[A-Za-z0-9_-]{20,200}", credential))
    # Ask for the full grant. A narrowed token could conceal an overprivileged client.
    form = urllib.parse.urlencode(dict(grant_type="client_credentials", client_secret=credential))
    grant = request(server, TOKEN, form.encode("ascii"))
    need(grant["scope"] == "auth_keys" and grant["tags"] == tag and grant["token_type"] == "Bearer"
         and grant["expires_in"] == 3600 and re.fullmatch("hskey-oauthtok-[A-Za-z0-9_-]{20,200}", grant["access_token"]))
    create = dict(reusable=False, ephemeral=False, preauthorized=True, tags=[tag])
    caps = dict(devices=dict(create=create))
    payload = json.dumps(dict(expirySeconds=TTL, capabilities=caps)).encode()
    key = request(server, KEYS, payload, grant["access_token"])
    need(key["keyType"] == "auth" and key["tags"] == [tag] and rt.digest(key["capabilities"]) == rt.digest(caps))
    expiry = key_expiry(key["expires"])
    need(expiry.tzinfo is not None and 20 < expiry.timestamp() - time.time() <= TTL + 5)
    need(TTL - 2 <= key["expirySeconds"] <= TTL and re.fullmatch("hskey-auth-[A-Za-z0-9_-]{20,200}", key["key"]))
    return key["key"]


def project(plan):
    ws = plan["workspace"]
    link = rt.private_json(rt.root.parent / "moonpool-reviewed.json")[ws]
    need(link["profile"] == rt.controller and link["binding"] == plan["binding"])
    cfg = rt.private_json(rt.root / "config.json")
    v = rt.private_json(rt.root / "policy.json")
    rows = sorted(rt.records(), key=lambda r: r["key"])
    need(len(rows) == 2 and len(cfg["projects"]) == 1 and rt.digest([cfg, v, rows]) == link["binding"])
    need(v == rt.private_json(rt.root / ("approval-" + v["answer"])))
    need(all(r["state"] == "success" and r["workspace"] == ws and r["plan"] == rt.digest(v)[:32]
             and r["revision"] == plan["revision"] == v["revision"] for r in rows))
    for other in rt.root.parent.glob("sprites-two*/config.json"):
        if other.parent != rt.root:
            need(not any(q["workspace"] == ws for q in decode(other.read_bytes())["projects"]))
    pin = v["pin"]
    path = pin["localPath"]
    need(str(Path(path).resolve(strict=True)) == path and
         dict(rt.workspace_pin(ws, path), host="local", instance=pin["instance"]) == pin)
    inv = decode(call([link["orca"], "worktree", "list", "--limit", "500", "--environment", "local", "--json"]))["result"]
    w, = [w for w in inv["worktrees"] if w["id"] == ws or w["path"] == path]
    need(inv["truncated"] is False and w["hostId"] == "local" and w["instanceId"] == pin["instance"]
         and w["id"] == ws and w["path"] == path and w["isArchived"] is False)
    p = owner["resolve"](cfg, ws, rows)
    need(owner["identity"](p) == owner["identity"](plan) and not p.get("tailscale"))
    seed, = [r for r in rows if r["kind"] == "seed"]
    need(seed["id"] == p["id"] and p["_fresh"] == rt.private_json(
        rt.root / ("fresh-seed-" + rt.digest([p["org"], p["id"]]))))
    rt.fly = rt.binary(cfg["fly"])
    rt.FRESH_POLICIES = frozenset([v["authority"]])
    report = rt.fresh_build(p, dict(org=p["org"], base=p["_templateBase"]))
    tool = report["tools"]["tailscale"]
    need(tool["command"] == tool["target"] == "/opt/moonpool/bin/tailscale")
    files = {Path(k).name: val for k, val in tool["members"].items()}
    x = rt.info(p)
    h = link["response"]["sprite"]
    need(all(x[k] and x[k] == h[k] for k in ("ref", "rootfs_volume_id", "org_id", "name", "organization",
             "created_at_ms", "fork_root_compute_id", "fork_origin", "config")))
    need(x.get("url_settings") == dict(auth="sprite", private_access="admins"))
    need(rt.default_settings(x) and x["fork_depth"] == 1 and x["rootfs_volume_id"] == p["_fresh"]["volume"]
         and x["fork_origin"]["checkpoint_id"] == p["_templateBase"]["checkpoint"])
    return cfg, p, files


def guest(p, data):
    # Static code only in argv. The one-use key takes the exec stdin pipe.
    code = (HERE / "headscale_guest.py").read_text()
    args = rt.cli(p, "exec", "--no-port-forward", "--stdin", "--", "/usr/bin/python3", "-IB", "-c", code)
    status, out = rt._run_managed(args, timeout=55, input_data=json.dumps(data).encode())
    need(status == 0 and len(out) < 1024)
    result = decode(out)
    need(result["stage"] in ("pending", "verified", "review"))
    return result


def enroll(plan, cfg, p, files):
    path = owner["network_path"](p)
    policy = dict(owner["identity"](p), hostname=plan["hostname"], domain=plan["suffix"],
                  approved=True, aclReviewed=False)
    profiles = cfg.get("networks", {})
    need(not profiles or profiles == {p["name"]: policy})
    pin = owner["network_pin"](p["name"], policy)
    fresh = not os.path.lexists(path)
    if fresh:
        need(plan["action"] == "join" and not profiles)
        record = dict(pin=pin, binding=secrets.token_hex(16), stage="new")
    else:
        record = rt.private_json(path)
        need(record["pin"] == pin and re.fullmatch(rt.op_key, record["binding"]))
        need(record["stage"] in ("sign-in", "shielded", "uncertain", "approval", "offline"))
    claim = rt.root / ("oauth-device-" + rt.digest([p["org"], p["id"]]))
    subject = rt.digest([plan[k] for k in ("origin", "user", "login", "tag", "client",
                                          "hostname", "suffix", "binding")] + [record["binding"]])
    if os.path.lexists(claim):
        need(rt.private_json(claim)["subject"] == subject and plan["action"] == "inspect")
    if plan["action"] == "join":
        need(record["stage"] in ("new", "sign-in") and not record.get("node"))
    receipt = rt.root / ("oauth-use-" + plan["nonce"])
    need(not os.path.lexists(receipt) and time.time() < plan["expires"])
    rt.reserve()
    rt.save(receipt, dict(action=plan["action"], at=int(time.time())))
    if fresh:
        rt.save(path, dict(record, stage="uncertain"))
    req = dict(id=p["id"], files=files, binding=record["binding"], node=record.get("node"),
               origin=plan["origin"], hostname=plan["hostname"], suffix=plan["suffix"],
               tag=plan["tag"], fresh=fresh, joining=plan["action"] == "join", phase="prepare")
    result = guest(p, req)
    if result["stage"] == "pending" and plan["action"] == "join":
        need(re.fullmatch(r"[0-9]+-[0-9]+-[0-9]+", result["generation"]))
        need(time.time() < plan["expires"] and project(plan)[1] == p)
        # Durable fence before the first credential exchange. Never auto-retry.
        rt.save(claim, dict(subject=subject, at=int(time.time())))
        rt.save(path, dict(record, stage="uncertain"))
        key = mint(plan)
        need(time.time() < plan["expires"] and project(plan)[1] == p)
        result = guest(p, dict(req, phase="join", generation=result["generation"], key=key))
    if result["stage"] == "verified":
        need(re.fullmatch("[a-zA-Z0-9_-]{1,100}", result["node"]))
        need(not record.get("node") or result["node"] == record["node"])
        rt.save(path, dict(record, node=result["node"], stage="shielded", at=int(time.time())))
    return result["stage"]


def main():
    os.umask(0o077)
    need(sys.platform == "darwin" and sys.flags.isolated and len(sys.argv) == 1)
    need(sys.stdin.isatty() and sys.stdout.isatty())
    owner["private"](rt.root.lstat(), directory=True)
    plan = approval()
    print("Signed project:", plan["org"], plan["name"], plan["id"], plan["revision"])
    need(input("Type " + plan["action"] + " for one paid device operation > ") == plan["action"])
    with rt.open_gate() as gate:
        need(not rt.locked(gate) and approval() == plan)
        rt.reserve(check_only=True)
        air(plan)
        need(request(plan["origin"], "/version")["commit"] == BUILD)
        stage = enroll(plan, *project(plan))
    print({"verified": "Bound device verified with shields up.",
           "pending": "Registration incomplete. Inspect before any further action.",
           "review": "Device requires private administrator review."}[stage])


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt):
        sys.exit("Device step blocked or uncertain. Check the private journal. Do not retry issuance.")
