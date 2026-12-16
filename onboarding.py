"""Owner-only local onboarding. Read config and share Moonpool's gate and identity checks."""
import argparse
from contextlib import contextmanager
from copy import deepcopy
import fcntl
import json
import os
from pathlib import Path
import re
import runpy
import secrets
import shlex
import stat
import subprocess
import sys
import time

here = Path(__file__).resolve().parent
rt = globals().get("shared_runtime") or runpy.run_path(str(here / "moonpool.py"))["runtime"]
stages = {
    "resume": "Dedicated daemon is stopped. Confirm enrollment to resume the same binding.",
    "system-device": "System Tailscale paths exist. Use a clean project without another daemon.",
    "dns": "Device DNS name differs from the approved tailnet and hostname. Access remains unchanged.",
    "listener": "Expected exactly one IPv4 loopback listener. Check the selected app and port.",
    "sign-in": "Sign in privately, then run inspect.",
    "approval": "Device approval required. Verify the device in the admin console, then inspect.",
    "offline": "Device is offline or starting. Inspect before resuming enrollment.",
    "shielded": "Inbound connections blocked. Review tailnet policy before allowing inbound.",
    "inbound": "Inbound allowed by device. Check tailnet grants before preview.",
    "preview": "Private mapping configured. Check shields, access policy and application identity.",
    "conflict": "Unexpected Serve configuration or ownership marker. Reconcile privately.",
}
actions = {
    "local": "Show local configuration and last known progress only.",
    "inspect": "Read this guest's private daemon and Serve state.",
    "enroll": "Start or resume the dedicated userspace device. New devices block inbound. Open private sign-in if needed.",
    "allow-inbound": "REMOVE shields on this device. Tailnet policy can now expose other services too.",
    "preview": "Enable background tailnet HTTPS on 443 for the selected HTTP app. Certificate names may be public.",
    "stop": "Remove only the matching Moonpool HTTPS mapping. Leave the app running.",
    "shield": "Block inbound connections to this dedicated device.",
    "down": "Disconnect this dedicated device from the tailnet. Preserve its state.",
}


def open_login(url):
    rt.require(sys.platform == "darwin" and isinstance(url, str) and
               re.fullmatch(r"https://login\.tailscale\.com/a/[a-zA-Z0-9_-]{1,256}", url))
    # No URL in argv, terminal output, logs or persistent state.
    subprocess.run(["/usr/bin/osascript", "-"], input=('open location "' + url + '"\n').encode(),
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=15)


def network_exec(project, code):
    command = rt.cli(project, "exec", "--no-port-forward", "--stdin",
                     "--", "python3", "-IB", "-")
    status, output = rt._run_managed(command, timeout=50, input_data=code.encode("utf-8"))
    rt.require(status == 0 and len(output) <= 8192)
    return json.loads(output)


root = rt.root
config = root / "config.json"


def private(st, directory=False):
    kind = stat.S_ISDIR if directory else stat.S_ISREG
    rt.require(kind(st.st_mode) and st.st_uid == os.getuid() and not st.st_mode & 0o077
               and (directory or st.st_nlink == 1), "root_permissions")


def unique(items):
    result = dict(items)
    rt.require(len(result) == len(items), "config_invalid")
    return result


def read_private(path):
    private(path.lstat())
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        private(os.fstat(stream.fileno()))
        value = json.loads(stream.read().decode("utf-8"), object_pairs_hook=unique)
        json.dumps(value, allow_nan=False)
        rt.require(isinstance(value, dict), "config_invalid")
        if path.name in ("config.json", "controller.json"):
            rt.require(value.get("controllerProfile", "default") == rt.controller, "foreign_profile")
        return value


@contextmanager
def locked():
    private(root.lstat(), directory=True)
    flags = os.O_APPEND | os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(root / "gate", flags, 0o600), "a") as gate:
        private(os.fstat(gate.fileno()))
        fcntl.flock(gate, fcntl.LOCK_EX)
        yield gate


def same(left, right):
    rt.require(rt.digest(left) == rt.digest(right), "changed")


def network_path(project):
    return root / ("network-" + rt.digest([project["org"], project["id"]]) + ".json")


def network_pin(profile, policy):
    return rt.digest([profile, policy["workspace"], policy["org"], policy["name"],
                      policy["id"], policy["hostname"], policy["domain"]])


def resolve(cfg, workspace, rows):
    project = rt.select(cfg, workspace, rows)
    if "destination" in project and "base" not in project:
        original = next(p for p in cfg["projects"] if p["workspace"] == workspace)
        if "base" in original:
            fork = next(r for r in rows if r.get("kind") == "fork"
                        and r.get("org") == project["org"]
                        and r.get("destination") == project["name"])
            rt.require(fork.get("linked") is True and fork.get("state") == "success"
                       and fork.get("child") == project["id"]
                       and fork.get("workspace") == workspace
                       and fork.get("id") == original["base"]["id"], "conflict")
    return project


def validate_network(cfg, profile, policy):
    hostname, port = policy["hostname"], policy.get("port")
    rt.require(re.fullmatch(rt.slug + r"\.ts\.net", policy["domain"]))
    rt.require(re.fullmatch(rt.slug, hostname) and not hostname.endswith("-")
               and (port is None or type(port) is int and 1024 <= port <= 65535))
    rt.require(sum(p["hostname"] == hostname for p in cfg["networks"].values()) == 1)
    rt.require(re.fullmatch(rt.slug, profile))


def hosted_account(domain):
    # A custom control server must never fall through to browser enrollment.
    path = next((str(p) for p in (Path.home()/".local/bin/tailscale",
                 Path("/Applications/Tailscale.app/Contents/MacOS/Tailscale"),
                 Path("/opt/homebrew/bin/tailscale"), Path("/usr/local/bin/tailscale"))
                 if p.is_file() and os.access(p, os.X_OK)), None)
    rt.require(path, "hosted_only")
    def query(*args):
        raw = subprocess.run([path, *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, timeout=8, check=True).stdout
        return json.loads(raw, object_pairs_hook=unique)
    check_hosted(domain, query("debug", "prefs"), query("status", "--json"))


def check_hosted(domain, prefs, status):
    rt.require(prefs.get("ControlURL", "").rstrip("/") in
               ("https://controlplane.tailscale.com", "https://login.tailscale.com")
               and status.get("BackendState") == "Running"
               and status.get("MagicDNSSuffix") == domain, "hosted_only")


def step(profile, action, expected=None):
    rt.require(re.fullmatch(rt.slug, profile))
    with locked() as gate:
        cfg = read_private(config)
        if expected is not None:
            same(cfg, expected)
        policy = cfg["networks"][profile]
        rows = rt.records()
        project = resolve(cfg, policy["workspace"], rows)
        rt.require("base" not in project and policy.get("approved") is True
                   and all(project[k] == policy[k] for k in ("org", "name", "id")))
        validate_network(cfg, profile, policy)
        hostname, port = policy["hostname"], policy.get("port")
        domain = policy["domain"]
        path = network_path(project)
        pin = network_pin(profile, policy)
        record = read_private(path) if os.path.lexists(path) else dict(
            pin=pin, binding=secrets.token_hex(16), stage="new")
        rt.require(record["pin"] == pin)
        rt.require(record["stage"] in (*stages, "new", "uncertain")
                   and re.fullmatch(rt.op_key, record["binding"]), "conflict")
        print("Moonpool", profile, project["org"] + "/" + project["name"], project["id"])
        print("Device", hostname + "." + domain)
        if port is not None:
            print("Preview target · tailnet HTTPS 443 → HTTP 127.0.0.1:" + str(port))
        print("Last local record", record["stage"], "·", actions[action])
        if action == "local":
            return record["stage"]
        rt.require(sys.stdin.isatty() and sys.stdout.isatty())
        rt.require(not any(r["state"] in ("running", "unknown")
                           for r in rt.own_records(project, rows)), "busy")
        rt.require(action == "enroll" or path.exists())
        if action in ("allow-inbound", "preview"):
            rt.require(port is not None and policy.get("aclReviewed") is True, "acl_required")
        if action == "enroll":
            rt.require(not project.get("tailscale"), "legacy_device")
            rt.require(sys.platform == "darwin", "mac_required")
        consent = action + " " + hostname
        fcntl.flock(gate, fcntl.LOCK_UN)
        if input("May wake Fly and cost money. Type " + consent + " to proceed > ") != consent:
            return
        fcntl.flock(gate, fcntl.LOCK_EX)
        same(cfg, read_private(config))
        same(rows, rt.records())
        if os.path.lexists(path):
            same(record, read_private(path))
        else:
            rt.require(record["stage"] == "new", "changed")
        if action == "enroll":
            hosted_account(domain)
        rt.fly = rt.binary(cfg.get("fly"))
        rt.reserve()
        rt.info(project)
        request = dict(action=action, id=project["id"], hostname=hostname, port=port, domain=domain,
                       binding=record["binding"], node=record.get("node"),
                       fresh=record["stage"] == "new")
        code = (here / "network_guest.py").read_text()
        code += "\nprint(json.dumps(onboard(" + repr(request) + ")))\n"
        record.update(stage="uncertain", at=int(time.time()))
        rt.save(path, record)
        result = network_exec(project, code)
        rt.require(result["stage"] in stages)
        if result.get("node"):
            rt.require(re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", result["node"])
                       and record.get("node", result["node"]) == result["node"])
            record["node"] = result["node"]
        record.update(stage=result["stage"], at=int(time.time()))
        rt.save(path, record)
    print(stages[result["stage"]])
    if type(result.get("shielded")) is bool:
        print("Shields enabled", result["shielded"])
    if result["stage"] == "preview":
        dns = result["dns"]
        rt.require(re.fullmatch(re.escape(hostname) + r"\.[a-z0-9.-]+\.ts\.net", dns))
        print("Private address", "https://" + dns + "/")
    if action == "enroll" and result["stage"] == "sign-in":
        open_login(result.get("url"))
    return result["stage"]


def confirm(prompt, phrase):
    return input(prompt + " Type " + phrase + " to approve or Enter to pause > ") == phrase


def choose(items):
    for i, item in enumerate(items, 1):
        print(i, item)
    answer = input("Choose a number or press Enter to exit > ").strip()
    if not answer:
        return None
    rt.require(answer.isdecimal() and 1 <= int(answer) <= len(items), "choice")
    return int(answer) - 1


def identity(project):
    return {k: project[k] for k in ("workspace", "org", "name", "id")}


def title(project):
    return (project["org"] + "/" + project["name"] + " · ID " + project["id"]
            + " · workspace " + ascii(project["workspace"]))


def select_profile(cfg, section, project):
    profiles = cfg.get(section, {})
    matches = []
    for name, policy in profiles.items():
        rt.require(re.fullmatch(rt.slug, name) and isinstance(policy, dict), "config_invalid")
        if (policy.get("workspace") == project["workspace"] or
                (policy.get("org") == project["org"] and policy.get("id") == project["id"])):
            same(identity(policy), identity(project))
            matches.append(name)
    if len(matches) > 1:
        rt.require(section == "moonpool", "conflict")
        print("Select the existing bot profile")
        selection = choose(matches)
        return None if selection is None else matches[selection]
    if matches:
        return matches[0]
    name = project["name"]
    if name in profiles:
        name = "project-" + rt.digest(identity(project))[:12]
    rt.require(name not in profiles, "conflict")
    return name


def commit(cfg, updated, project, rows=None):
    # Re-resolve the project and compare the entire private document after
    # prompting. The shared runtime performs fsync and atomic replacement.
    with locked():
        current = rt.records()
        if rows is not None:
            same(rows, current)
        same(project, resolve(cfg, project["workspace"], current))
        same(cfg, read_private(config))
        if rt.digest(updated) != rt.digest(cfg):
            rt.save(config, updated)
    return updated


def bot_setup(cfg, project, rows, grant):
    profile = select_profile(cfg, "moonpool", project)
    if not profile:
        return
    updated = deepcopy(cfg)
    profiles = updated.setdefault("moonpool", {})
    print("Bot profile", profile, "·", title(project))
    past = [r for r in rows if r.get("bot") == profile]
    for row in past:
        same(identity(row), identity(project))
    if profile not in profiles:
        rt.require(not past, "conflict")
        profiles[profile] = dict(identity(project), approveSpend=False,
                                 allowRecovery=False, tickets={})
    policy = profiles[profile]
    if not grant:
        if profile not in cfg.get("moonpool", {}):
            if not confirm("Save a local bot profile with spending and recovery off?", "save"):
                return
            commit(cfg, updated, project, rows)
        print("Profile ready. Register the adapter separately for the intended bot.")
        print("Server command", shlex.join([sys.executable, "-IB", str(here / "moonpool.py"), profile, rt.controller]))
        return

    tickets = policy.setdefault("tickets", {})
    used = {r.get("ticket") for r in past}
    rt.require(isinstance(tickets, dict) and all(
        re.fullmatch(rt.slug, key) and val in rt.jobs for key, val in tickets.items()
    ), "config_invalid")
    pending = [key for key in tickets if key not in used]
    if pending:
        for key in pending:
            print("Unused ticket", key, tickets[key])
        if policy.get("approveSpend") is True:
            print("Already authorized. Use the existing ticket or revoke it before adding another.")
            return
        rt.require(len(pending) == 1, "pending")
        ticket = pending[0]
        mode = tickets[ticket]
    else:
        modes = {"check": "Git integrity only", "review": "read-only Codex",
                 "build": "Codex with workspace writes"}
        selected = choose([k + " · " + v for k, v in modes.items()])
        if selected is None:
            return
        mode = list(modes)[selected]
        ticket = mode + "-" + secrets.token_hex(6)
        rt.require(ticket not in tickets and ticket not in used, "conflict")
        tickets[ticket] = mode
    if policy.get("approveSpend") is not True:
        rt.require(policy.get("allowRecovery", False) is False, "recovery")
    print("One", mode, "launch for profile", profile, "· ticket", ticket)
    print("All clients of this profile can use it. The bot chooses task text within the mode.")
    print("Fly charges and any model costs have no automatic limit. No job starts here.")
    if confirm("Authorize this spending?", "grant " + mode):
        policy["approveSpend"] = True
        commit(cfg, updated, project, rows)
        print("Authorized ticket", ticket, "· mode", mode, "· profile", profile)


def guided_network(cfg, project):
    profile = select_profile(cfg, "networks", project)
    if profile is None:
        return
    updated = deepcopy(cfg)
    networks = updated.setdefault("networks", {})
    policy = networks.setdefault(profile, dict(identity(project), aclReviewed=False))
    print("Private network profile", profile, "·", title(project))
    for access in cfg.get("moonpool", {}).values():
        if (access.get("workspace") == project["workspace"] and
                access.get("previewPreference") == "private" and
                all(access.get(k) == v for k, v in identity(project).items())):
            print("Approved plan suggests private preview on port", access["previewPort"])
            policy.setdefault("port", access["previewPort"])
            break
    if "hostname" not in policy:
        default = "moon-" + rt.digest(identity(project))[:12]
        policy["hostname"] = input("Unique neutral device name [" + default + "] > ").strip() or default
    if "domain" not in policy:
        policy["domain"] = input("Approved MagicDNS suffix such as example.ts.net > ").strip()
    print("Choose what to configure. Existing mappings remain until explicitly stopped.")
    selection = choose(["Tailscale device only", "Tailscale and private HTTPS preview"])
    if selection is None:
        return
    preview = selection == 1
    if preview and policy.get("port") is None:
        policy["port"] = int(input("HTTP port listening only on 127.0.0.1 (1024–65535) > "))
    validate_network(updated, profile, policy)
    path = network_path(project)
    if os.path.lexists(path):
        rt.require(read_private(path)["pin"] == network_pin(profile, policy), "conflict")
    print("Device", policy["hostname"] + "." + policy["domain"])
    if preview:
        print("Private HTTPS 443 → HTTP 127.0.0.1:" + str(policy["port"]))
    policy["approved"] = True
    if not confirm("Approve this project and save the local network profile only?", "save"):
        return
    cfg = commit(cfg, updated, project)
    last = step(profile, "local", cfg)
    print("Pause at any approval to resume later. Use only a clean guest with a dedicated identity.")
    print("Review outbound access first. Resuming a device may restore its saved access and Serve settings.")
    if not confirm("Continue with paid Fly access for setup?", "wake"):
        return
    action = "enroll" if last == "new" else "inspect"
    while True:
        stage = step(profile, action, cfg)
        if stage == "resume" or (stage == "sign-in" and action == "inspect"):
            action = "enroll"
        elif stage in ("sign-in", "approval", "offline"):
            if not confirm("After completing any browser or admin step, check progress?", "continue"):
                return
            action = "inspect"
        else:
            break
    if not preview or stage not in ("shielded", "inbound"):
        return
    print("Verify device, intended viewers only on TCP 443, MagicDNS, HTTPS certificates,")
    print("app identity and loopback binding. Certificate names may be public.")
    if not confirm("Have you reviewed grants and approved this policy?", "reviewed"):
        return
    reviewed = deepcopy(cfg)
    reviewed["networks"][profile]["aclReviewed"] = True
    cfg = commit(cfg, reviewed, project)
    if stage == "shielded":
        if step(profile, "allow-inbound", cfg) != "inbound":
            return
    print("Device inbound access is enabled. Pausing now leaves it enabled.")
    step(profile, "preview", cfg)


def wizard():
    rt.require(sys.platform == "darwin", "mac_required")
    rt.require(sys.stdin.isatty() and sys.stdout.isatty())
    with locked():
        cfg = read_private(config)
        rows = rt.records()
        projects = [resolve(cfg, p["workspace"], rows) for p in cfg["projects"]]
    linked = [p for p in projects if "base" not in p]
    rt.require(linked, "unlinked")
    rt.require(len({(p["org"], p["id"]) for p in linked}) == len(linked), "conflict")
    print("Moonpool owner setup · local linked projects")
    index = choose([title(p) for p in linked])
    if index is None:
        return
    project = linked[index]
    print("Selected", title(project))
    if not confirm("Confirm this exact linked target?", "select"):
        return
    choice = choose(["Hosted Tailscale only · set up or resume and optional preview",
                     "View local network progress", "Prepare or show bot profile",
                     "Authorize one bot job", "Stop this private preview",
                     "Block device inbound access", "Disconnect this device",
                     "Pair this project's phone approvals"])
    if choice is None:
        return
    if choice in (2, 3):
        bot_setup(cfg, project, rows, grant=choice == 3)
    elif choice == 0:
        rt.require(not project.get("tailscale"), "legacy_device")
        guided_network(cfg, project)
    elif choice == 7:
        runpy.run_path(str(here / "agency.py"))["enable_phone"](cfg, project, rows)
    else:
        profile = select_profile(cfg, "networks", project)
        rt.require(profile in cfg.get("networks", {}), "missing")
        step(profile, {1: "local", 4: "stop", 5: "shield", 6: "down"}[choice], cfg)


def main():
    os.umask(0o077)
    if sys.argv[1:] == ["headscale"]:
        os.execv(sys.executable, [sys.executable, "-IB", str(here / "headscale.py")])
    if sys.argv[1:] == ["controller"]:
        runpy.run_path(str(here / "agency.py"))["setup"]()
        return
    if len(sys.argv) == 1:
        wizard()
        return
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile")
    parser.add_argument("action", choices=actions, default="local", nargs="?")
    args = parser.parse_args()
    step(args.profile, args.action)


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt) as exc:
        messages = {
            "foreign_profile": "Choose the matching controller profile. Do not copy policy files.",
            "prerequisite": "Install Orca, Git, curl and gh on the controller path. Verify Fly CLI 0.5.34+.",
            "pairing": "Check the open private item number, owner comment event ID and bot identity.",
            "operation_limit": "Rolling operation limit reached. Wait and check billing before retrying.",
            "fly_unavailable": "Install Fly 0.5.34+ or provide its absolute executable path.",
            "busy": "Resolve open jobs first.",
            "choice": "Invalid selection. Restart owner setup.",
            "acl_required": "Review access policy first.",
            "changed": "Configuration, target or records changed. Restart owner setup.",
            "unlinked": "Link a project or complete a clean fork first.",
            "missing": "No network profile yet. Choose setup first.",
            "root_permissions": "Check private directory and file ownership and permissions.",
            "pending": "Multiple disabled tickets exist. Reconcile unused grants privately.",
            "recovery": "Disable dormant recovery permission before enabling spending.",
            "conflict": "Existing identity or policy conflict. Reconcile privately.",
            "hosted_only": "Hosted account mismatch. For Headscale use onboarding.py headscale with a signed plan.",
            "legacy_device": "Do not mix legacy Tailscale setup with dedicated enrollment.",
            "mac_required": "Guided setup and browser enrollment require a local Mac.",
        }
        sys.exit(messages.get(getattr(exc, "code", ""),
                              "Blocked or uncertain. Review private setup and inspect before retrying."))
