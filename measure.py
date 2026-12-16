"""Local builder primitive for isolated, single-mount payload directories.

No shell, links, executable probes or authority. Caller supplies a trusted,
already isolated directory descriptor and reviewed relative membership.
"""
import hashlib
import os
import stat


def measure(directory, approved, max_bytes=512*1024*1024):
    if not approved or any(not p or any(s in ("", ".", "..") for s in p.split("/")) for p in approved):
        raise ValueError("invalid membership")
    device = os.fstat(directory).st_dev
    result = {}

    def stable(s):
        return (s.st_dev,s.st_ino,s.st_nlink,s.st_mode,s.st_uid,s.st_gid,
                s.st_size,s.st_mtime_ns,s.st_ctime_ns)

    def walk(fd, expected, prefix):
        before = stable(os.fstat(fd))
        names = {p.split("/",1)[0] for p in expected}
        if set(os.listdir(fd)) != names:
            raise ValueError("incomplete or extra data")
        for name in names:
            st = os.stat(name, dir_fd=fd, follow_symlinks=False)
            leaf = name in expected
            children = {p[len(name)+1:] for p in expected if p.startswith(name+"/")}
            if (st.st_dev != device or st.st_mode & 0o7022 or leaf == bool(children)
                    or (leaf and (not stat.S_ISREG(st.st_mode) or st.st_nlink != 1
                                  or not 0 < st.st_size <= max_bytes))
                    or (not leaf and not stat.S_ISDIR(st.st_mode))):
                raise ValueError("unexpected object")
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            child = os.open(name, flags if leaf else flags | os.O_DIRECTORY, dir_fd=fd)
            try:
                if stable(os.fstat(child)) != stable(st):
                    raise ValueError("replacement")
                if leaf:
                    h = hashlib.sha256()
                    left = st.st_size
                    while left:
                        block = os.read(child, min(1048576,left))
                        if not block:
                            raise ValueError("short")
                        left -= len(block)
                        h.update(block)
                    if os.read(child,1):
                        raise ValueError("growth")
                    result[prefix+name] = h.hexdigest()
                else:
                    walk(child, children, prefix+name+"/")
                if stable(os.fstat(child)) != stable(st) or stable(
                        os.stat(name,dir_fd=fd,follow_symlinks=False)) != stable(st):
                    raise ValueError("drift")
            finally:
                os.close(child)
        if stable(os.fstat(fd)) != before or set(os.listdir(fd)) != names:
            raise ValueError("unstable directory")

    walk(directory,set(approved),"")
    return result
