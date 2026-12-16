"""Synthetic, isolated projections. No vendor bytes or live paths required."""
from dataclasses import replace
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import image_evidence as ev


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
        self.addCleanup(os.close, self.fd)
        self.home = root / "home/sprite"
        self.codex = self.home / ".codex"
        self.rules = self.codex / "AGENTS.md"
        self.link = self.codex / "packages/app-server-daemon"
        self.skill = self.home / ".grok/skills/sprite/SKILL.md"
        mask = os.umask(0o022)
        try:
            for tool in (".grok", ".codex"):
                folder = self.home / tool / "skills/sprite"
                folder.mkdir(parents=True)
                (folder / "SKILL.md").write_bytes(b"fixture skill\n")
            self.rules.write_bytes(b"fixture rules\n")
            self.link.parent.mkdir()
            os.umask(0)
            self.link.symlink_to("/opt/s2-default/share/s2-agents/codex-managed")
        finally:
            os.umask(mask)
        # Precomputed independently of both the files under test and the checker.
        self.pins = ev._Pins(
            os.getuid(), self.rules.stat().st_gid,
            "8cac4deaedb650731d076d19e3aed6ca389db98d2f2a305c9561f12c5b65f8f9",
            "87a6da7a17fad6a61c3600d8160c8b4e07deb180c9790ce9f858b32468fdcf86",
        )
        self.assertIs(self.check(), ev.Finding.PARTIAL)

    def check(self, image=ev.IMAGE, layers=ev.LAYERS, **changes):
        return ev._compare(self.fd, image, layers, replace(self.pins, **changes))

    def blocked(self, **changes):
        self.assertIs(self.check(**changes), ev.Finding.BLOCKED)

    def test_synthetic_match_is_never_approval(self):
        with self.assertRaises(TypeError):
            bool(self.check())
        self.assertIs(ev.compare(self.fd, ev.IMAGE, ev.LAYERS), ev.Finding.BLOCKED)

    def test_recorded_pins(self):
        self.assertEqual(ev.IMAGE, "ghcr.io/superfly/s2-default@sha256:9548be14359ba28b35de72836bfdc3cbb0d7b767c23310f357d7e3cf12813cf6")
        self.assertEqual(ev.LAYERS, (
            (9, "sha256:f1be9db62a6cbae82d1242b9d6c456d67136908dd5c159ff09c4a65b810c19c5"),
            (10, "sha256:9984b7462e7ab6507c0af27321f28153c75029266bf59f290dbb2bc08bb24882")))
        self.assertEqual(ev._PUBLIC, ev._Pins(
            1001, 1001,
            "cd5f585610c55ba79358f3770fcfa0c2e8e6d9283c3e8386defda3a7f277ea15",
            "783e0249553e1aa8ba37f38540f302c6a6c96db90d8d7bffd72d6a1008f223c8"))

    def test_identity_and_digest(self):
        self.blocked(image=ev.IMAGE.replace("superfly", "other"))
        self.blocked(image=ev.IMAGE[:-1] + "0")
        self.blocked(layers=ev.LAYERS[::-1])
        self.blocked(layers=ev.LAYERS[:1])
        self.blocked(layers=(ev.LAYERS[0], (10, "sha256:" + "0"*64)))
        self.blocked(instructions="0"*64)
        self.blocked(skill="0"*64)

    def test_missing_and_changed(self):
        self.skill.write_bytes(b"fixture sk1ll\n")
        self.blocked()
        self.skill.write_bytes(b"")
        self.blocked()
        self.skill.unlink()
        self.blocked()

    def test_modes_and_owners(self):
        self.blocked(uid=self.pins.uid + 1)
        self.blocked(gid=self.pins.gid + 1)
        self.rules.chmod(0o666)
        self.blocked()
        self.rules.chmod(0o644)
        self.codex.chmod(0o777)
        self.blocked()

    def test_hidden_and_credentials(self):
        for path in (self.codex / "auth.json", self.skill.parent / ".extra",
                     self.home / ".ssh", self.home / ".grok/config.toml"):
            path.touch()
            self.blocked()
            path.unlink()

    def test_reported_categories_individually_and_together(self):
        paths = [self.codex / "tmp", self.home / ".azure", self.home / ".supabase",
                 self.home / ".config", self.home / ".unknown"]
        for path in paths:
            path.mkdir()
            self.blocked()
            path.rmdir()
        for path in paths:
            path.mkdir()
        (paths[0] / "helper").symlink_to("missing")
        (paths[1] / "profile").touch()
        (paths[2] / "telemetry").touch()
        (paths[3] / "unclassified").touch()
        self.blocked()

    def test_parent_redirect(self):
        with tempfile.TemporaryDirectory() as other:
            moved = Path(other) / "moved"
            self.home.rename(moved)
            self.home.symlink_to(moved)
            self.blocked()

    def test_regular_replaced_by_link(self):
        self.skill.unlink()
        self.skill.symlink_to(self.codex / "skills/sprite/SKILL.md")
        self.blocked()

    def test_package_metadata_only(self):
        with patch("os.readlink", return_value=ev.LINK + "-other"):
            self.blocked()
        self.link.unlink()
        self.link.write_text(ev.LINK)
        self.blocked()

    def test_hardlink_identical_bytes(self):
        self.skill.unlink()
        os.link(self.codex / "skills/sprite/SKILL.md", self.skill)
        self.blocked()

    def test_fifo(self):
        self.rules.unlink()
        os.mkfifo(self.rules)
        self.blocked()

    def test_inaccessible(self):
        for op in ("listdir", "stat", "open", "read", "readlink"):
            with patch.object(os, op, side_effect=PermissionError):
                self.blocked()


if __name__ == "__main__":
    unittest.main()
