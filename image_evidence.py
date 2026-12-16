"""Offline comparison only. Never import from the runtime or draft adapter.

Input is a trusted, stable directory descriptor for an isolated projection
of the recorded entries. Image and layer identities come from the reviewer,
never from files in that projection. No archive extraction or guest code.
"""
from dataclasses import dataclass
from enum import Enum
import hashlib
import os
import stat


IMAGE = "ghcr.io/superfly/s2-default@sha256:9548be14359ba28b35de72836bfdc3cbb0d7b767c23310f357d7e3cf12813cf6"
LAYERS = (
    (9, "sha256:f1be9db62a6cbae82d1242b9d6c456d67136908dd5c159ff09c4a65b810c19c5"),
    (10, "sha256:9984b7462e7ab6507c0af27321f28153c75029266bf59f290dbb2bc08bb24882"),
)
LINK = "/opt/s2-default/share/s2-agents/codex-managed"


@dataclass(frozen=True)
class _Pins:
    uid: int
    gid: int
    instructions: str
    skill: str


_PUBLIC = _Pins(
    1001, 1001,
    "cd5f585610c55ba79358f3770fcfa0c2e8e6d9283c3e8386defda3a7f277ea15",
    "783e0249553e1aa8ba37f38540f302c6a6c96db90d8d7bffd72d6a1008f223c8",
)


class Finding(Enum):
    BLOCKED = "incomplete or different"
    PARTIAL = "recorded entries match, package target and final state unknown"

    def __bool__(self):
        raise TypeError("Evidence is not authorization")


def _tree(pins):
    # Directory maps, regular file digests and a single literal link.
    skills = {"sprite": {"SKILL.md": pins.skill}}
    return {
        ".codex": {"AGENTS.md": pins.instructions, "skills": skills,
                   "packages": {"app-server-daemon": None}},
        ".grok": {"skills": skills},
    }


def _same(a, b):
    return os.path.samestat(a, b) and (a.st_mode, a.st_uid, a.st_gid, a.st_nlink,
            a.st_size, a.st_ctime_ns, a.st_mtime_ns) == (b.st_mode, b.st_uid, b.st_gid,
            b.st_nlink, b.st_size, b.st_ctime_ns, b.st_mtime_ns)


def _entries(parent, expected, pins, device, depth=0):
    before = os.fstat(parent)
    if sorted(os.listdir(parent)) != sorted(expected):
        return False
    for name, value in expected.items():
        item = os.stat(name, dir_fd=parent, follow_symlinks=False)
        directory = isinstance(value, dict)
        if item.st_dev != device or (not directory and item.st_nlink != 1):
            return False
        # The two enclosing folders are synthetic, not attested layer entries.
        if depth < 2:
            if not stat.S_ISDIR(item.st_mode) or item.st_mode & 0o7022:
                return False
        else:
            mode = (stat.S_IFDIR | 0o755 if directory else
                    stat.S_IFLNK | 0o777 if value is None else stat.S_IFREG | 0o644)
            if (item.st_mode, item.st_uid, item.st_gid) != (mode, pins.uid, pins.gid):
                return False
        if value is None:
            if os.readlink(name, dir_fd=parent) != LINK:
                return False
        else:
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            fd = os.open(name, flags | (os.O_DIRECTORY if directory else 0), dir_fd=parent)
            try:
                if not _same(item, os.fstat(fd)):
                    return False
                if directory:
                    if not _entries(fd, value, pins, device, depth + 1):
                        return False
                else:
                    digest = hashlib.sha256()
                    while chunk := os.read(fd, 65536):
                        digest.update(chunk)
                    if digest.hexdigest() != value:
                        return False
            finally:
                os.close(fd)
        if not _same(item, os.stat(name, dir_fd=parent, follow_symlinks=False)):
            return False
    return _same(before, os.fstat(parent))


def compare(root_fd, image, layers):
    """Compare with fixed public evidence. Neither result certifies cleanliness."""
    return _compare(root_fd, image, layers, _PUBLIC)


def _compare(root_fd, image, layers, pins):
    if type(root_fd) is not int or root_fd < 0 or image != IMAGE or layers != LAYERS:
        return Finding.BLOCKED
    try:
        tree = {"home": {"sprite": _tree(pins)}}
        if _entries(root_fd, tree, pins, os.fstat(root_fd).st_dev):
            return Finding.PARTIAL
    except (OSError, NotImplementedError):
        pass
    return Finding.BLOCKED
