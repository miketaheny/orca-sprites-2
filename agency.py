"""Private controller policy, immutable onboarding plans and owner decisions."""
import base64
import json
import os
from pathlib import Path
import re
import runpy
import secrets
import shutil
import shlex
import subprocess
import sys
import tempfile
import time

here = Path(__file__).resolve().parent
owner = runpy.run_path(str(here / "onboarding.py"),
                       init_globals={"shared_runtime": globals().get("shared_runtime")})
rt = owner["rt"]
root = rt.root
config = owner["config"]
read = owner["read_private"]
locked = owner["locked"]
need = rt.require
policy_file = root / "controller.json"
manager = "moonpool-controller"
repo_pattern = r"[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}"
question = "Approve only this Moonpool action and its stated costs?"
accept = "Approve once"
options = [{"label": "Decline"}, {"label": accept}]


def orca(policy, *args):
    result = json.loads(rt.run([policy["orca"], "bot", *args, "--environment", "local", "--json"]),
                        object_pairs_hook=rt.unique_json)
    need(result.get("ok") is True and isinstance(result.get("result"), dict), "orca_unavailable")
    return result["result"]


def item(policy):
    result = orca(policy, "item", "show", policy["number"])
    obj = result["item"]
    need(str(obj.get("number")) == policy["number"], "pairing")
    pin = dict(uid=obj["uid"], bot=obj["owner"]["botId"], chat=obj["chat"]["id"])
    need(all(isinstance(v, str) and v.strip() for v in pin.values()) and obj.get("status") and obj["status"] not in ("done", "canceled", "cancelled"),
         "item_closed")
    if "account" in policy or "item" in policy:
        need(policy.get("item") == pin, "item_changed")
    events = result["events"]
    need(not result.get("truncated"), "item_history_unavailable")
    need(events and all(re.fullmatch(r"e[0-9]+", e["id"]) for e in events) and len({e["id"] for e in events}) == len(events), "item_invalid")
    need(all(int(a["id"][1:]) < int(b["id"][1:]) for a, b in zip(events, events[1:])), "item_invalid")
    return pin, events


def registration(policy, bot, profile, *, draft=False, verify_only=False):
    # Called only under the controller gate after private owner approval.
    name = profile
    adapter = "draft.py" if draft else "moonpool.py"
    argv = [policy["python"], "-IB", str(here / adapter), profile, rt.controller]
    if draft:
        argv.append(rt.digest(policy))
    need(all(Path(v).is_absolute() and Path(v).is_file() and v.isprintable()
             for v in (argv[0], argv[2], policy["orca"])) and re.fullmatch(rt.slug, profile),
         "unsafe_install_path")
    command = shlex.join(argv)
    record = root / ("registration-" + rt.digest([bot, name]) + ".json")
    bots = orca(policy, "list")["bots"]
    need(sum(b["id"] == bot for b in bots) == 1, "bot_changed")
    current = orca(policy, "tools", "--bot", bot)
    own = [t for t in current["own"] if t["name"] == name]
    need(not any((t if isinstance(t, str) else t["name"]) == name
                 for t in current["inherited"]), "tool_collision")
    if os.path.lexists(record):
        saved = read(record)
        need(saved.get("command") == rt.digest(command) and saved["state"] == "added"
             and len(own) == 1 and saved["tool"] == rt.digest(own[0]), "registration_uncertain")
        return
    need(not verify_only, "registration_missing")
    need(not own, "tool_collision")
    rt.save(record, dict(command=rt.digest(command), state="uncertain"))
    result = orca(policy, "tools", "add", command, "--name", name, "--bot", bot)
    need(result["tool"]["name"] == name, "registration_uncertain")
    tools = orca(policy, "tools", "--bot", bot)["own"]
    matches = [t for t in tools if t["name"] == name]
    need(len(matches) == 1, "registration_uncertain")
    rt.save(record, dict(command=rt.digest(command), state="added", tool=rt.digest(matches[0])))


def discover():
    # Never expand the allowlist from inventory. Return only an explicit choice.
    if not owner["confirm"]("List up to 30 GitHub repositories and Fly organizations?", "list"):
        return None, None
    selected = []
    for command, field, pattern in (
            (["gh", "repo", "list", "--limit", "30", "--json", "nameWithOwner"],
             "nameWithOwner", repo_pattern),
            (["fly", "orgs", "list", "--json"], "Slug", rt.slug)):
        try:
            if command[0] == "fly":
                command[0] = rt.binary(None)
            result = json.loads(rt.run(command))
            values = sorted({r[field] for r in result if re.fullmatch(pattern, r[field])})
        except Exception:
            values = []
        print("Choose", field, "or press Enter for manual entry.")
        index = owner["choose"](values) if values else None
        selected.append(values[index] if index is not None else None)
    return selected


def pair_owner(*, draft=False):
    policy = dict(controllerProfile=rt.controller, orca=os.environ.get("ORCA_CLI_COMMAND") or shutil.which("orca"),
                  python=sys.executable, bases={}, repos=[], bots=[])
    need(policy["orca"] and os.path.isabs(policy["orca"]) and
         Path(policy["orca"]).is_file() and os.access(policy["orca"], os.X_OK), "prerequisite")
    print("Trusted executables", policy["orca"], policy["python"], here)
    if not owner["confirm"]("Read a private bot item and available bot IDs?", "read"):
        return None
    policy["number"] = input("Dedicated open item number > ").strip()
    need(re.fullmatch(r"[1-9][0-9]*", policy["number"]))
    pin, events = item(policy)
    print("Verify item UID, bot and chat", ascii(pin))
    event = input("Event ID of your own earlier private comment on this item > ").strip()
    actor = next((e["actor"] for e in events if e["id"] == event and e["kind"] == "commented"), {})
    need(actor.get("kind") == "owner" and actor.get("person", {}).get("accountId"), "pairing")
    policy.update(item=pin, account=actor["person"]["accountId"])
    if draft:
        policy["ownerEvent"] = event
    print("Verify your owner account", ascii(policy["account"]))
    if not owner["confirm"]("Trust this exact owner and private bot item?", "pair"):
        return None
    policy["bots"] = [pin["bot"]]
    bots = orca(policy, "list")["bots"]
    return policy, bots


def planning_preference():
    """Private first-pairing suggestion only. Never merge it into a live policy."""
    path = root / "planning-base.json"
    if not os.path.lexists(path):
        return None
    pref = read(path)
    need(set(pref) == {"org", "base", "volume", "reference"}, "config_invalid")
    base = pref["base"]
    need(isinstance(base, dict) and set(base) == {"name", "id", "checkpoint", "marker"}
         and all(isinstance(x, str) and re.fullmatch(rt.slug, x)
                 for x in [pref["org"], *base.values()]), "config_invalid")
    volume = pref["volume"]
    need(isinstance(volume, str) and volume and volume.isprintable() and volume.strip() == volume,
         "config_invalid")
    encoded = base64.urlsafe_b64encode(volume.encode()).decode().rstrip("=")
    need(pref["reference"] == "cp:" + encoded + ":" + base["checkpoint"], "checkpoint_changed")
    return pref


def setup():
    need(sys.platform == "darwin" and sys.stdin.isatty() and sys.stdout.isatty(), "mac_required")
    need(all(shutil.which(tool, path=rt.env["PATH"]) for tool in ("gh", "git", "curl")), "prerequisite")
    print("Controller profile", rt.controller)
    os.umask(0o077)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    with locked():
        if not os.path.lexists(config):
            cfg = None
        else:
            cfg = read(config)
        existing = read(policy_file) if os.path.lexists(policy_file) else None
        preference = None if existing else planning_preference()
        need(cfg is not None or not existing, "missing")
        initial = cfg is None
        if initial:
            cfg = {"controllerProfile": rt.controller, "projects": []}
        need(manager not in cfg.get("moonpool", {}), "tool_collision")
    if existing:
        policy = existing
        print("Saved controller for bot", policy["item"]["bot"], "· item", policy["number"])
        added = input("Additional trusted owner/repo names or Enter to keep defaults > ").split()
        if added:
            need(all(re.fullmatch(repo_pattern, r) for r in added))
            print("Allow GitHub reads for", added)
            if not owner["confirm"]("Only after finishing pending plans. Add these repositories?", "add"):
                return
            with locked():
                owner["same"](policy, read(policy_file))
                policy = dict(policy, repos=sorted(set(policy["repos"] + added)))
                rt.save(policy_file, policy)
    else:
        paired = pair_owner()
        if not paired:
            return
        policy, bots = paired
        pin = policy["item"]
        for b in bots:
            print(ascii(b["name"]), ascii(b["id"]))
        extra = input("Other allowed target bot IDs separated by spaces, or Enter > ").split()
        need(all(sum(b["id"] == value for b in bots) == 1 for value in [pin["bot"], *extra]), "bot_changed")
        need(len(set(extra + policy["bots"])) == len(extra) + 1, "bot_changed")
        policy["bots"].extend(extra)
        repo, organization = discover()
        policy["repos"] = [repo] if repo else input("Trusted GitHub owner/repo names separated by spaces > ").split()
        need(policy["repos"] and all(re.fullmatch(repo_pattern, r) for r in policy["repos"]))
        suggestion = preference
        if suggestion:
            print("Local planning preference", suggestion)
            if organization and organization != suggestion["org"]:
                print("Selected organization differs. Enter the base manually.")
                suggestion = None
        while True:
            name = input("Enter for suggested base or type another name > ").strip() if suggestion else None
            if suggestion and not name:
                org, base = suggestion["org"], dict(suggestion["base"])
                name = base["name"]
            else:
                name = name or input("Clean base name > ").strip()
                org = organization or input("Fly organization slug > ").strip()
                base = dict(name=name, id=input("Immutable base ID > ").strip(),
                            checkpoint=input("Current reviewed checkpoint > ").strip(),
                            marker=input("Exact audited clean marker > ").strip())
            organization = suggestion = None
            need(all(re.fullmatch(rt.slug, x) for x in [org, *base.values()]))
            need(name not in policy["bases"])
            print("Review this exact independent private, unregistered base", org, base)
            if not owner["confirm"]("Attest clean disk, tools, marker and checkpoint?", "clean"):
                return
            policy["bases"][name] = dict(org=org, base=dict(base, approvedClean=True))
            policy.setdefault("default", name)
            if input("Add another approved override base? Type yes > ") != "yes":
                break
        path = input("Absolute Fly executable path or Enter for automatic discovery > ").strip()
        if path:
            need(os.path.isabs(path) and os.access(path, os.X_OK) and Path(path).is_file())
            need(cfg.get("fly", path) == path, "changed")
        rt.binary(path or cfg.get("fly"))
        policy["port"] = int(input("Default loopback port [5173] > ") or 5173)
        need(1024 <= policy["port"] <= 65535)
        policy["preview"] = input("Suggest private preview by default? Type yes > ") == "yes"
        print("Default base", policy["default"], "· trusted repos", policy["repos"],
              "· allowed bot IDs", policy["bots"], "· preview", policy["preview"], policy["port"])
        if not owner["confirm"]("Save these local defaults without granting spend?", "save"):
            return
        with locked():
            need(not os.path.lexists(policy_file), "changed")
            need(preference == planning_preference(), "changed")
            if initial:
                need(not os.path.lexists(config), "changed")
                rt.save(config, cfg)
            else:
                owner["same"](cfg, read(config))
            if path and "fly" not in cfg:
                rt.save(config, dict(cfg, fly=path))
            rt.save(policy_file, policy)
    if owner["confirm"]("Register controller MCP on " + policy["item"]["bot"] + "?", "register"):
        with locked():
            owner["same"](policy, read(policy_file))
            registration(policy, policy["item"]["bot"], manager)
        print("Controller registered. Verify the bot's tool list before use.")


def github(repo, suffix=""):
    return json.loads(rt.run(["gh", "api", "--hostname", "github.com", "repos/" + repo + suffix]))


def inspect_repo(repo):
    meta = github(repo)
    need(meta["full_name"] == repo and not meta.get("archived"), "repository_changed")
    revision = github(repo, "/commits/HEAD")["sha"]
    need(re.fullmatch(rt.oid, revision))
    items = github(repo, "/contents?ref=" + revision)
    files = {f["name"] for f in items if f.get("type") == "file"}
    managers = [manager for file, manager in (
        ("package-lock.json", "npm"), ("pnpm-lock.yaml", "pnpm"),
        ("yarn.lock", "yarn"), ("bun.lock", "bun"), ("poetry.lock", "poetry"),
        ("Cargo.lock", "cargo")) if file in files]
    manager_name = managers[0] if len(managers) == 1 else "ambiguous"
    stack, script, port = "unknown", "none", None
    if "package.json" in files:
        package = github(repo, "/contents/package.json?ref=" + revision)
        pkg = json.loads(base64.b64decode(package["content"]))
        deps = {**pkg.get("devDependencies", {}), **pkg.get("dependencies", {})}
        stack = "vite" if "vite" in deps else "next" if "next" in deps else "node"
        match = re.fullmatch(r"vite(?: --port ([0-9]{1,5}))?", pkg.get("scripts", {}).get("dev", ""))
        script = "vite" if match else "unrecognized"
        if match and match[1]:
            port = int(match[1])
        if not pkg.get("packageManager", "npm").split("@")[0] == manager_name:
            manager_name = "ambiguous"
    return dict(repo=repo, repoId=meta["id"], revision=revision, stack=stack,
                manager=manager_name, dev=script, detectedPort=port)


def pack(plan):
    repo, rev = plan["repo"], plan["revision"]
    need(github(repo)["id"] == plan["repoId"], "repository_changed")
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        def git(*args, data=None):
            cmd = ["git", "-C", tmp, "-c", "core.hooksPath=/dev/null",
                   "-c", "credential.helper=!gh auth git-credential", *args]
            code, out = rt._run_managed(cmd, timeout=90, input_data=data)
            need(code == 0, "source_fetch_failed")
            return out
        git("init", "--bare", "-q")
        git("fetch", "--depth=1", "--no-tags", "--no-recurse-submodules",
            "https://github.com/" + repo + ".git", rev)
        need(git("rev-parse", "FETCH_HEAD").decode().strip() == rev)
        objects = git("rev-list", "--objects", "--no-object-names", rev)
        filename = Path(tmp) / "source.pack"
        with filename.open("xb") as output:
            subprocess.run(["git", "-C", tmp, "-c", "core.hooksPath=/dev/null",
                            "pack-objects", "--stdout"], input=objects, env=rt.env,
                           cwd=root, stdout=output, stderr=subprocess.DEVNULL,
                           timeout=90, check=True)
        need(0 < filename.stat().st_size <= rt.MAX_BUNDLE_BYTES, "source_too_large")
        return filename.read_bytes()


def challenge(policy, profile, plan, text):
    _, events = item(policy)
    key = secrets.token_hex(16)
    now = int(time.time())
    context = text + "\nMoonpool " + key + " · expires in 15 minutes · " + rt.digest(plan)[:16]
    record = dict(key=key, controller=rt.controller, profile=profile, policy=rt.digest(policy), plan=plan, planHash=rt.digest(plan),
                  created=now, after=events[-1]["id"], contextHash=rt.digest(context))
    with locked():
        rt.save(root / ("decision-" + key + ".json"), record)
    return dict(decision=key, item=policy["number"], context=context, ask=question,
                options=[o["label"] for o in options])


def verify(policy, record):
    _, events = item(policy)
    ids = [e["id"] for e in events]
    need(record["after"] in ids, "item_history_unavailable")
    recent = events[ids.index(record["after"]) + 1:]
    asks = [e for e in recent if e["kind"] == "commented" and "ask" in e["data"]]
    need(len(asks) == 1, "missing_or_ambiguous_question")
    event = asks[0]
    ask = event["data"]["ask"]
    need(set(ask) == {"context", "questions"}, "question_changed")
    need(event["actor"]["kind"] == "bot"
         and policy["item"]["bot"] and event["actor"].get("botId") == policy["item"]["bot"]
         and re.fullmatch(r"e[0-9]+", event["id"])
         and ("verification" not in record["plan"] or
              ask["context"].startswith(disclosure(record["plan"]["verification"])))
         and rt.digest(ask.get("context")) == record["contextHash"]
         and ask["questions"] == [dict(prompt=question, options=options)], "question_changed")
    answers = [e for e in recent if e["kind"] == "commented"
               and e["data"].get("answers") == event["id"]]
    need(sum("answers" in e.get("data", {}) for e in recent) == 1, "ambiguous_answer")
    need(len(answers) == 1 and recent.index(answers[0]) > recent.index(event), "answer_required")
    answer = answers[0]
    need("ask" not in answer["data"] and "answers" not in event["data"], "ambiguous_answer")
    need(policy["account"] and answer["actor"]["kind"] == "owner"
         and answer["actor"]["person"]["accountId"] == policy["account"]
         and answer["data"].get("text") == accept, "not_approved")
    if "answer" not in record or record.get("renewing"):
        need(0 <= time.time() - record["created"] < 900, "approval_expired")
    return rt.digest([event, answer])


def workspace(slot):
    pin = read(root / (slot + ".json"))
    ws = pin["workspace"]
    need(slot == "ws-" + rt.digest([rt.controller, ws])[:16], "workspace_changed")
    owner["same"](pin, rt.workspace_pin(ws, pin["localPath"]))
    return pin


def verification(policy, base):
    table=policy.get("freshBuilds",{})
    need(isinstance(table,dict),"invalid_mode")
    if base not in table:
        return dict(mode="independent")
    need(isinstance(table[base],str) and re.fullmatch("[0-9a-f]{64}",table[base]),"invalid_mode")
    return dict(mode="fresh-fork",inventory=table[base])


def disclosure(choice):
    if choice["mode"]=="independent":
        return "Independent verification required. "
    return ("Fresh-fork mode for first checkout only. Trust the new Sprite to report its own files. "
            "A compromised Sprite can lie. Signed build " + choice["inventory"] + ". ")


def plan_project(policy, args):
    need(not {"verification","mode","fresh","inventory","_fresh"}.intersection(args),"owner_policy_only")
    slot = args["slot"]
    need(re.fullmatch(r"ws-[0-9a-f]{16}", slot) and args["repo"] in policy["repos"],
         "unapproved_source")
    bot = args.get("bot", policy["item"]["bot"])
    base = args.get("base", policy["default"])
    need(base in policy["bases"] and bot in policy["bots"], "target_not_allowed")
    dest = args["destination"]
    need(re.fullmatch(rt.slug, dest) and not dest.endswith("-"), "invalid_destination")
    with locked():
        pin = workspace(slot)
        ws = pin["workspace"]
        cfg = read(config)
        binding = dict(policy["bases"][base], workspace=ws, destination=dest)
        candidate = dict(cfg, projects=cfg["projects"] + [binding])
        project = rt.select(candidate, ws, rt.records())
        need("base" in project and not any(r.get("destination") == dest and
             r["org"] == project["org"] for r in rt.records()), "destination_reserved")
        rt._validate_fork_local(project)
        name = "moonpool-" + slot[3:]
        need(name not in cfg.get("moonpool", {}), "tool_collision")
    need(binding["base"]["name"] == base, "base_changed")
    choice=verification(policy,base)
    if choice["mode"]=="fresh-fork":
        project["_fresh"]=choice
    try:
        need(rt.ten_gate(project, "plan") == rt.TEN_LOCK, "ten_incomplete")
    except rt.SafeError as exc:
        return dict(state="blocked", executable=False, tools=rt.ten_blockers(exc.code),
                    selection=dict(org=binding["org"], base=base, checkpoint=binding["base"]["checkpoint"],
                                   destination=dest, repo=args["repo"], slot=slot),
                    nextStep="Verify the template independently. No decision created.")
    source = inspect_repo(args["repo"])
    mode = args.get("setup", "source")
    need(mode in ("source", "install", "vite", "vite-hooks"), "unsupported_stack")
    if mode != "source":
        need(source["manager"] == "npm" and source["stack"] in ("node", "vite", "next"),
             "choose_source_only")
    if mode.startswith("vite"):
        need(source["stack"] == "vite", "choose_source_only")
        need(source["dev"] == "vite" or args.get("override") == "direct-vite",
             "confirm_direct_vite_override")
    port = int(args.get("port") or source["detectedPort"] or policy["port"])
    need(1024 <= port <= 65535, "invalid_port")
    preview = args.get("preview", "private" if policy["preview"] else "off")
    need(preview in ("off", "private"))
    steps = ["fork", "seed"]
    if mode != "source":
        steps.append("install")
    if mode.startswith("vite"):
        steps.append("start")
    plan = dict(source, verification=choice, templateProfile=rt.TEN_LOCK, workspacePin=pin, binding=binding, slot=slot, bot=bot, profile=name, port=port,
                steps=steps, hooks=mode == "vite-hooks", preview=preview,
                configHash=rt.digest(cfg), fly=rt.digest(cfg.get("fly")))
    b = binding["base"]
    text = (f"Link {slot} to {binding['org']}/{dest} from {base} ({b['id']}) "
            f"checkpoint {b['checkpoint']} after history checks. Require all ten tools before checkout. Paid Fly disk, compute and network, "
            f"no price cap. Seed {source['repo']} at {source['revision']} as a shallow detached checkout. "
            f"Detected {source['stack']} / {source['manager']} / dev {source['dev']}. ")
    if "install" in steps:
        text += "Run guest npm ci with network " + ("and lifecycle hooks. " if plan["hooks"]
                                                   else "without lifecycle hooks. ")
    if "start" in steps:
        text += f"Run repository Vite code detached on 127.0.0.1:{port}. "
    text += (f"Register {name} for bot {bot} with separate per-job consent. "
             f"Preview preference {preview}, no inbound change. No automatic deletion.")
    return challenge(policy, manager, plan, disclosure(choice)+text)


def job_request(policy, profile, args):
    mode, task = args["mode"], args["task"]
    need(mode in rt.jobs and len(task) <= 1000 and task.isprintable()
         and (task == "" if mode == "check" else task.strip()), "invalid_task")
    with locked():
        cfg = read(config)
        access = cfg["moonpool"][profile]
        need(access.get("phoneEnabled") is True and access["botId"] == policy["item"]["bot"],
             "phone_disabled")
        project = owner["resolve"](cfg, access["workspace"], rt.records())
        owner["same"](owner["identity"](access), owner["identity"](project))
        revision = access["revision"]
        need(re.fullmatch(rt.oid, revision))
        plan = dict(mode=mode, taskHash=rt.digest(task), target=owner["identity"](project),
                    revision=revision, configHash=rt.digest(cfg))
    text = (f"One {mode} job for {profile} on {project['org']}/{project['name']} ({project['id']}) "
            f"at HEAD {revision}, including existing working changes. "
            "Fly and applicable model costs without a price cap. "
            + {"check": "Git integrity only.", "review": "Read-only Codex.",
               "build": "Codex workspace writes."}[mode] + " Task " + json.dumps(task))
    return challenge(policy, profile, plan, text)


def enable_phone(cfg, project, rows):
    profile = owner["select_profile"](cfg, "moonpool", project)
    need(profile and profile in cfg.get("moonpool", {}), "missing")
    access = cfg["moonpool"][profile]
    policy = read(policy_file)
    print("Verify intended bot for profile", profile, "·", owner["title"](project))
    bot = access.get("botId") or input("Exact trusted bot ID to pair > ").strip()
    need(bot in policy["bots"])
    print("Target bot", bot)
    revision = access.get("revision") or input("Approved guest HEAD (40 lowercase hex) > ").strip()
    need(re.fullmatch(rt.oid, revision))
    print("Pinned HEAD", revision)
    if not owner["confirm"]("Pair a private approval item for this project?", "pair"):
        return
    number = input("Dedicated open item number for this bot > ").strip()
    need(re.fullmatch(r"[1-9][0-9]*", number))
    pin, events = item(dict(orca=policy["orca"], number=number))
    need(pin["bot"] == bot)
    print("Verify", ascii(pin))
    event = input("Event ID of your own earlier private comment > ").strip()
    actor = next(e["actor"] for e in events if e["id"] == event and e["kind"] == "commented")
    need(actor["kind"] == "owner" and actor["person"]["accountId"] == policy["account"])
    if owner["confirm"]("Permit one job per verified owner answer for this exact profile?", "enable"):
        updated = owner["deepcopy"](cfg)
        updated["moonpool"][profile].update(phoneEnabled=True, revision=revision, botId=bot,
                                            phoneItem=pin, phoneNumber=number)
        owner["commit"](cfg, updated, project, rows)
        print("Paired. No job or standing spend grant created.")


def status(key, record, rows):
    steps = [rt._public_row(r) for r in rows if r.get("plan") == key]
    result = dict(decision=key, state=record.get("state", "awaiting_owner"), operations=steps,
                  sleep="unconfirmed")
    if "binding" in record["plan"]:
        plan = record["plan"]
        result.update(slot=plan["slot"], destination=plan["binding"]["destination"],
                      preview=plan["preview"], port=plan["port"], profile=plan["profile"])
        if record.get("linked"):
            result["child"] = record["linked"]
            result["networkHints"] = rt.network_hints(dict(
                org=plan["binding"]["org"], id=record["linked"]))
        result["next"] = ("use the owner wizard for private Serve" if
                          record.get("state") == "registered" and plan["preview"] == "private"
                          else "done" if record.get("state") == "registered"
                          else "wait or reconcile" if any(s["state"] != "success" for s in steps)
                          else "apply after approval")
    return result


def advance(key, path, record, policy, gate, rows, cfg):
    plan = record["plan"]
    binding = plan["binding"]
    need(plan.get("templateProfile") == rt.TEN_LOCK, "template_changed")
    choice=verification(policy,binding["base"]["name"])
    owner["same"](choice,plan.get("verification"))
    fresh=choice["mode"]=="fresh-fork"
    ws = binding["workspace"]
    scope=dict(choice,plan=key,revision=plan["revision"],workspace=ws,org=binding["org"],
               destination=binding["destination"])
    need(rt.digest(cfg.get("fly")) == plan["fly"], "changed")
    owner["same"](plan["workspacePin"], workspace(plan["slot"]))
    previous = [r for r in rows if r.get("plan") == key]
    attempted = record.get("attempted", [])
    need(attempted == plan["steps"][:len(attempted)] and len(previous) == len(attempted)
         and sorted(r["kind"] for r in previous) == sorted(attempted)
         and all(r["workspace"] == ws and r["org"] == binding["org"]
                 and r["revision"] == plan["revision"] for r in previous), "journal_changed")
    if previous:
        need(rt.digest(cfg) == record["resumeHash"], "changed")
    if not previous:
        rt.reserve(check_only=True)
        before = rt.digest(cfg)
        entry = dict(binding, onboarding=key)
        if entry in cfg["projects"]:
            without = dict(cfg, projects=[p for p in cfg["projects"] if p != entry])
            need(rt.digest(without) == plan["configHash"], "changed")
        else:
            need(before == plan["configHash"], "changed")
            cfg["projects"].append(entry)
        project = rt.select(cfg, ws, rows)
        if fresh:
            project["_fresh"]=scope
        need("base" in project and not any(r.get("destination") == binding["destination"]
             and r["org"] == binding["org"] for r in rows), "destination_reserved")
        rt.fly = rt.binary(cfg.get("fly"))
        try:
            need(rt.ten_gate(project, "plan") == rt.TEN_LOCK)
            meta = rt.info(project)
            rt.checkpoint(project, meta)
            need(rt.ten_gate(project, "fork", meta) == rt.TEN_LOCK)
        except Exception:
            record["state"] = "preflight_blocked"
            rt.save(path, record)
            raise
        need(rt.digest(read(config)) == before, "changed")
        record["resumeHash"] = rt.digest(cfg)
        rt.save(path, record)
        rt.save(config, cfg)
    else:
        entry = next(p for p in cfg["projects"] if p["workspace"] == ws)
        owner["same"](entry, dict(binding, onboarding=key))
        if any(r["state"] != "success" for r in previous):
            return status(key, record, rows)
        project = owner["resolve"](cfg, ws, rows)
        fork = next(r for r in previous if r["kind"] == "fork")
        need(fresh==("_fresh" in project),"mode_changed")
        if fresh:
            owner["same"](project["_fresh"],dict(scope,child=fork["child"],fork=fork["key"],
                                               volume=fork["freshScope"]["volume"]))
        need(project["id"] == fork["child"] and project["name"] == binding["destination"],
             "target_changed")
        need(record.get("linked", project["id"]) == project["id"] and
             all(r["id"] == project["id"] and r["name"] == project["name"]
                 for r in previous if r["kind"] != "fork"), "target_changed")
        record["linked"] = project["id"]
        rt.save(path, record)
    active = [r for r in rt.own_records(project, rows) if r["state"] in ("unknown", "running")]
    need(not active, "busy")
    done = {r["kind"] for r in previous}
    pending = [s for s in plan["steps"] if s not in done]
    if pending:
        rt.reserve(check_only=True)
        action = pending[0]
        rt.fly = rt.binary(cfg.get("fly"))
        if action == "seed":
            need(rt.ten_gate(project, action, rt.info(project), plan["revision"]) == rt.TEN_LOCK)
        data = pack(plan) if action == "seed" else None
        owner["same"](cfg, read(config))
        need(verify(policy, record) == record["answer"], "answer_changed")
        need(0 <= time.time() - record["approved"] < 3600, "approval_expired")
        owner["same"](plan["workspacePin"], workspace(plan["slot"]))
        owner["same"](policy, read(policy_file))
        record.setdefault("attempted", []).append(action)
        rt.save(path, record)
        grant = dict(plan=key, revision=plan["revision"], port=plan["port"], hooks=plan["hooks"])
        row = rt.launch(project, action, active, gate, transfer_data=data, grant=grant)
        return status(key, record, [row, *rows])
    profile = plan["profile"]
    access = dict(owner["identity"](project), botId=plan["bot"], revision=plan["revision"],
                  approveSpend=False, allowRecovery=False, tickets={},
                  phoneEnabled=plan["bot"] == policy["item"]["bot"],
                  previewPreference=plan["preview"], previewPort=plan["port"])
    owner["same"](cfg, read(config))
    profiles = cfg.setdefault("moonpool", {})
    if profile not in profiles:
        profiles[profile] = access
        record["resumeHash"] = rt.digest(cfg)
        rt.save(path, record)
        rt.save(config, cfg)
    else:
        owner["same"](profiles[profile], access)
    registration(policy, plan["bot"], profile)
    record["state"] = "registered"
    rt.save(path, record)
    return status(key, record, rows)


def handle(profile, action, args):
    os.umask(0o077)
    owner["private"](root.lstat(), directory=True)
    original = policy = read(policy_file)
    need(policy.get("item", {}).get("bot") and policy.get("account"), "pairing")
    if profile != manager:
        access = read(config)["moonpool"][profile]
        need(("phoneItem" in access) == ("phoneNumber" in access), "pairing")
        if "phoneItem" in access:
            policy = dict(original, item=access["phoneItem"], number=access["phoneNumber"])
    if action == "slots":
        need(profile == manager, "controller_only")
        with locked():
            used = {p["workspace"] for p in read(config)["projects"]}
            return dict(slots=[f.stem for f in root.glob("ws-*.json")
                               if re.fullmatch(r"ws-[0-9a-f]{16}", f.stem)
                               and workspace(f.stem)["workspace"] not in used])
    if action == "plan":
        need(profile == manager, "controller_only")
        return plan_project(policy, args)
    if action == "request_job":
        need(profile != manager, "project_only")
        return job_request(policy, profile, args)
    key = args["decision"]
    need(re.fullmatch(rt.op_key, key))
    path = root / ("decision-" + key + ".json")
    with locked() as gate:
        owner["same"](original, read(policy_file))
        record = read(path)
        need(record.get("key") == key and record.get("controller") == rt.controller
             and record["profile"] == profile and record["planHash"] == rt.digest(record["plan"]),
             "changed")
        plan = record["plan"]
        rows = rt.records()
        cfg = read(config)
        if action == "progress":
            return status(key, record, rows)
        need(record["policy"] == rt.digest(policy), "changed")
        if profile != manager:
            owner["same"](access, cfg["moonpool"][profile])
            need(access.get("phoneEnabled") is True and access.get("botId") == policy["item"]["bot"],
                 "bot_changed")
        if action == "renew":
            need(profile == manager and not record.get("renewing") and record.get("state") == "approved"
                 and time.time() - record["approved"] >= 3600, "renewal_unavailable")
            completed = [r for r in rows if r.get("plan") == key]
            need(completed and all(r["state"] == "success" for r in completed), "reconcile_first")
            _, events = item(policy)
            binding = plan["binding"]
            context = disclosure(plan["verification"]) + (f"Extend Moonpool {key} once for one hour. Continue only remaining steps "
                       f"on {binding['org']}/{binding['destination']} ({record.get('linked', 'linked fork')}) "
                       f"for {plan['slot']} from {plan['repo']} at {plan['revision']}. "
                       f"All ten tools required before checkout. Steps {plan['steps']}, npm hooks {plan['hooks']}, loopback port {plan['port']}, "
                       f"register {plan['profile']} for {plan['bot']}. Uncapped Fly charges. "
                       f"Decision expires in 15 minutes. {secrets.token_hex(16)}")
            record.update(renewing=True, after=events[-1]["id"], created=int(time.time()),
                          contextHash=rt.digest(context))
            rt.save(path, record)
            return dict(decision=key, item=policy["number"], context=context, ask=question,
                        options=[o["label"] for o in options])
        need(action == "apply")
        need(record.get("state") != "preflight_blocked", "preflight_blocked")
        if "taskHash" in plan:
            need(rt.digest(args.get("task")) == plan["taskHash"], "task_changed")
        else:
            need("task" not in args, "invalid_request")
        if record.get("state") in ("registered", "consumed"):
            raise rt.SafeError("decision_used")
        if "answer" not in record or record.get("renewing"):
            if not record.get("renewing"):
                need(rt.digest(cfg) == plan["configHash"], "changed")
            record["answer"] = verify(policy, record)
            record.update(state="approved", approved=int(time.time()), renewing=False)
            rt.save(path, record)
        else:
            need(verify(policy, record) == record["answer"], "answer_changed")
        limit = 3600 if profile == manager else 900
        start = record["approved"] if profile == manager else record["created"]
        need(0 <= time.time() - start < limit, "approval_expired")
        if profile == manager:
            return advance(key, path, record, policy, gate, rows, cfg)
        need(rt.digest(cfg) == plan["configHash"], "changed")
        access = cfg["moonpool"][profile]
        project = owner["resolve"](cfg, access["workspace"], rows)
        owner["same"](owner["identity"](project), plan["target"])
        active = [r for r in rt.own_records(project, rows) if r["state"] in ("running", "unknown")]
        need(not active, "busy")
        rt.reserve(check_only=True)
        record["state"] = "consumed"
        rt.save(path, record)
        req = dict(action="submit", ticket=key, mode=plan["mode"], task=args["task"])
        # A single transient mode grant, never a persisted standing spend switch.
        return rt.bot_call(cfg, profile, dict(access, approveSpend=True, tickets={key: plan["mode"]}),
                           req, project, rows, active, rt.jobs, gate,
                           decision=key, revision=plan["revision"])
