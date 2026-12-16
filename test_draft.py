"""Offline draft-only pairing, registration and replay tests."""
import json
import os
from pathlib import Path
import runpy
import shlex
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch


class DraftTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name).resolve()
        with patch.dict(os.environ, HOME=str(home), MOONPOOL_PROFILE="draft-fixture"):
            self.d = runpy.run_path("draft.py")["generate"].__globals__
        d = self.d
        self.rt = d["rt"]
        self.cmd = None
        self.revision = "a" * 40
        self.bot = "helper"
        self.row = dict(hostId="local", id="w", instanceId="i", path=str(home), isArchived=False)
        self.active = self.row.copy()
        self.inventory = dict(worktrees=[self.row], totalCount=1, truncated=False, hostScope=dict(hostIds=["local"]))
        self.actor = dict(kind="owner", person=dict(accountId="owner"))
        self.meta = dict(full_name="example/garden", archived=False, private=True, id=9, default_branch="main")

        def fake_orca(policy, command, *args):
            if command == "list":
                return dict(bots=[dict(id=self.bot)])
            if command == "item":
                return dict(item=dict(number=1, uid="u", owner=dict(botId="helper"), chat=dict(id="c"),
                                      status="open"), events=[dict(id="e3", actor=self.actor, kind="commented")])
            self.assertEqual(command, "tools")
            if args[0] == "add":
                self.assertIsNone(self.cmd)
                self.cmd = shlex.split(args[1])
                return dict(tool=dict(name=d["NAME"]))
            return dict(own=[dict(name=d["NAME"])] if self.cmd else [], inherited=[])

        def fake_github(repo, suffix=""):
            self.assertEqual(repo, "example/garden")
            if suffix:
                self.assertEqual(suffix, "/git/ref/heads/main")
                return dict(object=dict(sha=self.revision))
            return self.meta

        def fake_cli(policy, command, *args):
            if command == "show":
                self.assertEqual(args, ("--worktree", "active"))
                return dict(worktree=self.active)
            self.assertEqual(command, "list")
            return self.inventory

        def keep(mock):
            self.addCleanup(mock.stop)
            return mock.start()
        self.proc = keep(patch.object(subprocess, "Popen", side_effect=AssertionError("unexpected process")))
        keep(patch.dict(d["agency"]["item"].__globals__, orca=fake_orca))
        keep(patch.dict(d["agency"], orca=fake_orca, github=fake_github))
        keep(patch.dict(d, worktree=fake_cli))
        keep(patch("os.getcwd", return_value=str(home)))
        inputs = ["read", "1", "e3", "pair", "example/garden", self.revision, "example", "base",
                  "base-id", "clean-v1", "cp:vol-a:clean-v1", "garden", "save", "register"]
        with patch.dict(os.environ, ORCA_CLI_COMMAND=sys.executable), patch("builtins.input", side_effect=inputs), \
                patch("builtins.print"), patch.object(sys.stdin, "isatty", return_value=True), \
                patch.object(sys.stdout, "isatty", return_value=True), patch.object(sys, "platform", "darwin"):
            d["pair"]()
        self.policy = json.loads(d["policy_path"].read_text())
        self.assertEqual(self.cmd[3:], [d["NAME"], "draft-fixture", self.rt.digest(self.policy)])
        self.assertEqual(Path(self.cmd[2]).name, "draft.py")

    def tearDown(self):
        self.proc.assert_not_called()
        self.assertFalse(any(p.name.startswith(("op-", "ws-", "decision-", "controller.", "config."))
                             for p in self.rt.root.iterdir()))

    def call(self, name="draft", **args):
        return self.d["dispatch"](self.cmd[-1], dict(method="tools/call",
                                  params=dict(name="moonpool_" + name, arguments=args)))

    def test_one_non_executable_draft(self):
        tools = self.d["dispatch"](self.cmd[-1], dict(method="tools/list"))["tools"]
        self.assertEqual([t["name"] for t in tools], ["moonpool_draft"])
        draft = json.loads(self.call()["content"][0]["text"])
        self.assertFalse(draft["executable"] or draft["preview"])
        self.assertEqual(draft["proposed"]["reference"], "cp:vol-a:clean-v1")
        self.assertNotIn("approvedClean", json.dumps([self.policy, draft]))
        self.assertNotIn("marker", json.dumps([self.policy, draft]))
        self.assertNotIn("decision", draft)
        self.assertEqual(self.d["output"].stat().st_mode & 0o777, 0o600)
        self.assertTrue(self.call()["isError"])
        for action in ("plan", "apply", "renew", "submit", "recover", "request_job"):
            self.assertTrue(self.call(action)["isError"])
            result = self.d["mcp"]["call"]("moonpool-controller",
                        dict(name="moonpool_" + action, arguments=draft))
            self.assertTrue(result["isError"])
        self.assertTrue(self.d["mcp"]["call"]("moonpool-controller",
                        dict(name="moonpool_apply", arguments={"decision": "b"*32}))["isError"])

    def test_scope_and_identity(self):
        for args in (dict(repo="other/source"), dict(bot="other"), dict(setup="install"),
                     dict(preview=True), dict(decision="a"*32)):
            self.assertTrue(self.call(**args)["isError"])
        for obj, change in [(self.row, dict(hostId="remote")), (self.row, dict(instanceId="changed")),
                            (self.row, dict(path="/")), (self.inventory, dict(truncated=True)),
                            (self.actor, dict(kind="bot")), (self.meta, dict(id=10)),
                            (self.meta, dict(private=False)), (self.meta, dict(full_name="other/source"))]:
            with patch.dict(obj, change):
                self.assertTrue(self.call()["isError"])
        for attr, value in [("revision", "b"*40), ("bot", "other")]:
            with patch.object(self, attr, value):
                self.assertTrue(self.call()["isError"])
        for field in ("inode", "device"):
            with patch.dict(self.policy["pin"], {field: -1}):
                self.assertRaises(self.rt.SafeError, self.d["workspace"], self.policy)
        with patch.dict(self.active, id="other"):
            self.assertRaises(self.rt.SafeError, self.d["workspace"], self.policy, True)
        self.assertFalse(self.d["output"].exists())

    def test_changed_policy_expiry_and_registration(self):
        with patch("time.time", return_value=time.time()+86401):
            self.assertTrue(self.call()["isError"])
        for ref in ["clean-v1", "cp:vol-a:other", "cp:vol-b:clean-v1"]:
            with patch.dict(self.policy["target"], reference=ref):
                self.rt.save(self.d["policy_path"], self.policy)
                self.assertTrue(self.call()["isError"])
                self.assertTrue(self.d["dispatch"](self.rt.digest(self.policy),
                                dict(method="tools/call", params=dict(name="moonpool_draft")))["isError"])
        self.rt.save(self.d["policy_path"], self.policy)
        next(self.rt.root.glob("registration-*.json")).unlink()
        self.assertTrue(self.call()["isError"])
        self.assertFalse(self.d["output"].exists())


if __name__ == "__main__":
    unittest.main()
