"""Moonpool's per-bot stdio MCP adapter. Run with isolated Python (-IB)."""
import json
import os
import re
import runpy
import sys
from pathlib import Path
from types import ModuleType

# The panel bundles this exact source. Resolve only beside the trusted adapter,
# never in the bot's working directory. Do not run the worker's stdin entry point.
if __name__ == "__main__":
    selected = sys.argv.pop() if len(sys.argv) == 3 else "default"
    if os.environ.get("MOONPOOL_PROFILE", selected) != selected:
        sys.exit("Controller profile mismatch")
    os.environ["MOONPOOL_PROFILE"] = selected
runtime = ModuleType("sprites_two")
source = Path(__file__).resolve().with_name("src").joinpath("runtime.ts").read_text("utf-8")
embedded = re.search(r"export const runtime = String\.raw`([^`]+)`;\s*$", source)
if embedded is None:
    sys.exit("Moonpool runner unavailable")
exec(embedded[1], runtime.__dict__)

TICKET = {"type": "string", "pattern": "^[a-z0-9][a-z0-9-]{0,62}$"}
JOB = {"type": "string", "pattern": "^[0-9a-f]{32}$"}


def tool(action, description, fields, required):
    return {
        "name": "moonpool_" + action,
        "description": description,
        "inputSchema": {
            "type": "object", "properties": fields, "required": required,
            "additionalProperties": False,
        },
    }


TOOLS = [
    tool("slots", "List reserved, unlinked controller workspace slots locally.", {}, []),
    tool("plan", "Controller only. Read approved GitHub metadata and preview one new project. "
         "No Fly action. Ask the owner on the paired private item using the exact returned fields.",
         {"slot": TICKET, "repo": {"type": "string"}, "destination": TICKET,
          "bot": {"type": "string"}, "base": TICKET,
          "setup": {"type": "string", "enum": ["source", "install", "vite", "vite-hooks"]},
          "port": {"type": "string"}, "preview": {"type": "string", "enum": ["private", "off"]},
          "override": {"type": "string", "enum": ["direct-vite"]}},
         ["slot", "repo", "destination"]),
    tool("request_job", "Prepare one paid job decision on the project's paired private item. "
         "Task is visible to item participants. Never supply secrets.",
         {"mode": {"type": "string", "enum": list(runtime.jobs)},
          "task": {"type": "string", "maxLength": 1000}}, ["mode", "task"]),
    tool("apply", "Verify the exact owner answer and start or advance one approved step. "
         "For jobs supply the exact original task. Do not replace uncertain decisions.",
         {"decision": JOB, "task": {"type": "string"}}, ["decision"]),
    tool("progress", "Read local onboarding or job progress without waking Fly.",
         {"decision": JOB}, ["decision"]),
    tool("renew", "Prepare a new owner question to continue an expired partially completed project.",
         {"decision": JOB}, ["decision"]),
    tool("submit", "Spend one owner ticket on the pinned Sprite. Check requires an empty "
         "task. Review is read-only. Build permits workspace edits. Never send secrets. "
         "Repeat only the identical request for the same ticket.",
         {"ticket": TICKET, "mode": {"type": "string", "enum": list(runtime.jobs)},
          "task": {"type": "string", "maxLength": 4000}}, ["ticket", "mode", "task"]),
    tool("status", "Read local status and final result without waking Fly. Supply exactly "
         "one of job or ticket. Agent claims are unverified. Exit does not prove sleep.",
         {"job": JOB, "ticket": TICKET}, []),
    tool("recover", "With owner approval only, wake Fly to read one unknown job's marker. "
         "Never relaunches. Follow with status.", {"job": JOB}, ["job"]),
]


def call(profile, params):
    try:
        spec = next(t for t in TOOLS if t["name"] == params["name"])
        schema = spec["inputSchema"]
        args = params.get("arguments", {})
        runtime.require(isinstance(args, dict) and
                        set(schema["required"]) <= args.keys() <= schema["properties"].keys()
                        and all(isinstance(v, str) for v in args.values()), "invalid_request")
        action = spec["name"].removeprefix("moonpool_")
        if action in ("slots", "plan", "request_job", "apply", "progress", "renew"):
            agency = runpy.run_path(str(Path(__file__).resolve().with_name("agency.py")),
                                    init_globals={"shared_runtime": runtime})
            result = agency["handle"](profile, action, args)
        else:
            runtime.require(profile != "moonpool-controller", "project_only")
            result = runtime.main(dict(args, action=action), bot=profile)
        return {"content": [{"type": "text", "text": json.dumps(result)}]}
    except runtime.SafeError as error:
        code = error.code
    except Exception:
        code = "request_uncertain"
    return {"isError": True, "content": [{"type": "text", "text": code}]}


def dispatch(profile, request):
    method = request.get("method")
    params = request.get("params", {})
    if method == "initialize":
        version = params.get("protocolVersion")
        if version not in ("2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"):
            version = "2025-06-18"
        return {"protocolVersion": version, "capabilities": {"tools": {}},
                "serverInfo": {"name": "moonpool", "version": "0.3.0"}}
    if method == "ping":
        return {}
    if method == "tools/list":
        common = {"moonpool_progress", "moonpool_apply"}
        controller = {"moonpool_slots", "moonpool_plan", "moonpool_renew"}
        return {"tools": [t for t in TOOLS if t["name"] in common or
                          (t["name"] in controller) == (profile == "moonpool-controller")]}
    if method == "tools/call":
        return call(profile, params)
    return None


def serve(profile, handler=dispatch):
    stream = sys.stdin.buffer
    while True:
        line = stream.readline(65537)
        if not line:
            return
        reply = {"jsonrpc": "2.0", "id": None}
        try:
            if len(line) > 65536:
                while line and not line.endswith(b"\n"):
                    line = stream.readline(65537)
                raise ValueError()
            req = json.loads(line, object_pairs_hook=runtime.unique_json)
            if not isinstance(req, dict) or req.get("jsonrpc") != "2.0":
                raise ValueError()
            if "id" not in req:
                continue  # Notifications cannot authorize calls.
            if type(req["id"]) not in (str, int):
                raise ValueError()
            reply["id"] = req["id"]
            result = handler(profile, req)
            if result is None:
                reply["error"] = {"code": -32601, "message": "Method not found"}
            else:
                reply["result"] = result
        except Exception:
            reply["error"] = {"code": -32600, "message": "Invalid request"}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    if len(sys.argv) != 2 or not re.fullmatch(runtime.slug, sys.argv[1]):
        sys.exit("Expected a Moonpool profile name")
    serve(sys.argv[1])
