"""One private source draft. No worker configuration, slot or decision."""
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys
import time

NAME = "moonpool-draft"
if __name__ == "__main__":
    if (len(sys.argv) != 3 or sys.argv[1] != "pair") and (
            len(sys.argv) != 4 or sys.argv[1] != NAME or not re.fullmatch("[a-f0-9]{64}", sys.argv[3])):
        sys.exit("Expected pair draft-<profile> or a registered draft command")
    profile = sys.argv[2]
    if not re.fullmatch("draft-[a-z0-9-]{1,25}", profile) or os.getenv("MOONPOOL_PROFILE", profile) != profile:
        sys.exit("Use a dedicated draft profile")
    os.environ["MOONPOOL_PROFILE"] = profile

here = Path(__file__).resolve().parent
mcp = runpy.run_path(str(here / "moonpool.py"))
rt = mcp["runtime"]
agency = runpy.run_path(str(here / "agency.py"), init_globals={"shared_runtime": rt})
owner = agency["owner"]
need = rt.require
policy_path = rt.root / "draft-policy.json"
output = rt.root / "source-draft.json"


def worktree(policy, *args):
    # 'active' resolves the CLI caller's cwd. rt.run uses the state directory.
    data = subprocess.check_output([policy["orca"], "worktree", *args, "--environment", "local", "--json"],
                                   env=rt.env, stderr=subprocess.DEVNULL, timeout=15)
    result = json.loads(data, object_pairs_hook=rt.unique_json)
    need(result["ok"] is True, "workspace_unavailable")
    return result["result"]


def workspace(policy, active=False):
    pin = policy.get("pin")
    path = os.getcwd() if active else pin["localPath"]
    inventory = worktree(policy, "list", "--limit", "500")
    rows = inventory["worktrees"]
    need(inventory["truncated"] is False and inventory["totalCount"] == len(rows)
         and inventory["hostScope"]["hostIds"] == ["local"], "workspace_unavailable")
    matches = [r for r in rows if r["path"] == path]
    need(len(matches) == 1 and str(Path(path).resolve(strict=True)) == path, "workspace_changed")
    row = matches[0]
    need(row["hostId"] == "local" and row["isArchived"] is False
         and all(isinstance(row[k], str) and row[k] for k in ("instanceId", "id"))
         and sum(r["id"] == row["id"] for r in rows) == 1, "workspace_changed")
    if active:
        current = worktree(policy, "show", "--worktree", "active")["worktree"]
        need(all(row[k] == current[k] for k in ("id", "instanceId", "hostId", "path", "isArchived")),
             "workspace_changed")
    actual = dict(rt.workspace_pin(row["id"], path), instance=row["instanceId"], host="local")
    if pin is not None:
        owner["same"](pin, actual)
    return actual


def source(repo, revision):
    need(re.fullmatch(agency["repo_pattern"], repo) and re.fullmatch(rt.oid, revision), "invalid_source")
    meta = agency["github"](repo)
    need(meta["full_name"] == repo and meta["archived"] is False and meta["private"] is True
         and type(meta["id"]) is int and meta["id"] > 0 and meta["default_branch"] == "main",
         "repository_changed")
    need(agency["github"](repo, "/git/ref/heads/main")["object"]["sha"] == revision,
         "revision_changed")
    return dict(repo=repo, repoId=meta["id"], revision=revision)


def validate(policy):
    target = policy["target"]
    need(set(target) == {"org", "name", "id", "checkpoint", "reference", "destination"}
         and all(re.fullmatch(rt.slug, v) for k, v in target.items() if k != "reference")
         and target["destination"] != target["name"] and not target["destination"].endswith("-")
         and re.fullmatch(r"cp:[A-Za-z0-9_.-]+:" + re.escape(target["checkpoint"]), target["reference"]),
         "invalid_target")
    bot = policy["item"]["bot"]
    need(policy["controllerProfile"] == rt.controller and policy["bots"] == [bot]
         and policy["repos"] == [policy["source"]["repo"]] and policy["bases"] == {}
         and policy["mode"] == "pending-source-only" and 0 <= time.time() - policy["created"] < 86400,
         "draft_changed")
    _, events = agency["item"](policy)
    need(any(e["id"] == policy["ownerEvent"] and e["kind"] == "commented"
             and e["actor"]["kind"] == "owner" and e["actor"]["person"]["accountId"] == policy["account"]
             for e in events), "pairing")
    need(sum(b["id"] == bot for b in agency["orca"](policy, "list")["bots"]) == 1, "bot_changed")


def pair():
    need(sys.platform == "darwin" and sys.stdin.isatty() and sys.stdout.isatty(), "mac_required")
    need(not os.path.lexists(rt.root), "profile_in_use")
    rt.root.mkdir(mode=0o700, parents=True)
    paired = agency["pair_owner"](draft=True)
    if not paired:
        return
    policy, _ = paired
    policy["pin"] = workspace(policy, active=True)
    print("Verify this active local CLI workspace", ascii(policy["pin"]))
    repo = input("One private GitHub owner/repo > ").strip()
    src = source(repo, input("Full main commit > ").strip())
    target = {k: input(label + " > ").strip() for k, label in (
        ("org", "Organization"), ("name", "Pending base name"), ("id", "Immutable base ID"),
        ("checkpoint", "Short checkpoint name"), ("reference", "Exact qualified cp reference"),
        ("destination", "Proposed fresh destination"))}
    policy.update(mode="pending-source-only", repos=[repo], source=src, target=target, created=int(time.time()))
    validate(policy)
    print("Pending base, unverified. One non-executable source draft within 24 hours. No approval or preview.",
          ascii(src), ascii(target))
    if not owner["confirm"]("Save exact draft policy?", "save"):
        return
    with agency["locked"]():
        workspace(policy, active=True)
        need(not os.path.lexists(policy_path), "changed")
        rt.save(policy_path, policy)
    if owner["confirm"]("Register draft-only MCP on " + policy["item"]["bot"] + "?", "register"):
        with agency["locked"]():
            owner["same"](policy, agency["read"](policy_path))
            workspace(policy, active=True)
            validate(policy)
            agency["registration"](policy, policy["item"]["bot"], NAME, draft=True)
        print("Verify moonpool-draft on the paired bot.")


def generate(expected):
    with agency["locked"]():
        policy = agency["read"](policy_path)
        need(rt.digest(policy) == expected and not os.path.lexists(output), "draft_changed_or_used")
        validate(policy)
        agency["registration"](policy, policy["item"]["bot"], NAME, draft=True, verify_only=True)
        workspace(policy)
        src = policy["source"]
        owner["same"](src, source(src["repo"], src["revision"]))
        workspace(policy)
        owner["same"](policy, agency["read"](policy_path))
        draft = dict(state="pending-unverified-base", executable=False, setup="source", preview=False,
                     bot=policy["item"]["bot"], workspace=policy["pin"], source=src,
                     proposed=policy["target"], created=int(time.time()))
        rt.save(output, draft)
        return draft


def dispatch(expected, request):
    method = request["method"]
    if method in ("initialize", "ping"):
        return mcp["dispatch"](NAME, request)
    if method == "tools/list":
        return {"tools": [mcp["tool"]("draft", "One pending source draft only. No approval or execution.", {}, [])]}
    if method == "tools/call":
        try:
            params = request["params"]
            need(params["name"] == "moonpool_draft" and params.get("arguments", {}) == {}, "draft_only")
            return {"content": [{"type": "text", "text": json.dumps(generate(expected))}]}
        except Exception as exc:
            return {"isError": True, "content": [{"type": "text", "text": getattr(exc, "code", "draft_blocked")}]}


if __name__ == "__main__":
    os.umask(0o077)
    if sys.argv[1] == "pair":
        try:
            pair()
        except (Exception, KeyboardInterrupt) as exc:
            sys.exit("Draft setup stopped. Check private state before retrying. " + getattr(exc, "code", "uncertain"))
    else:
        mcp["serve"](sys.argv[3], dispatch)
