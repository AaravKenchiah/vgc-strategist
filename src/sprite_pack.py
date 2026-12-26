"""Bounded, read-only index of a user's local authorized Smogon sprite checkout.

Only the verified gen5 battle and gen6/gen8 mini-sprite directories are scanned.
The HTTP caller supplies a normalized key, never a path. Nothing is downloaded,
copied into this repository, or inferred from a related/base species form.
"""
from contextlib import contextmanager
from dataclasses import dataclass
import os
from pathlib import Path
import re
import stat
import unicodedata

ROLES = ("front", "back", "icon")
KEY_PATTERN = re.compile(r"[a-z0-9]{1,100}\Z")
# The source encodes punctuation with underscores and a distinct form as -o....
# Only the verified -vsmogon icon vendor suffix is supported as a fallback.
_FILE_PATTERN = re.compile(
    r"s(?P<species>[\w .'’♀♂]+?)(?:-o(?P<form>[\w .'’♀♂]+?))?"
    r"(?P<back>-b)?(?P<vendor>-vsmogon)?\.(?P<ext>png|gif)\Z", re.IGNORECASE
)
_SOURCES = (
    (("src", "sprites", "gen5"), False),
    (("src", "minisprites", "pokemon", "gen6"), True),
    (("src", "minisprites", "pokemon", "gen8"), True),
)
MAX_DIRECTORY_ENTRIES = 20_000
MAX_KEYS_PER_ROLE = 20_000
MAX_IMAGE_BYTES = 2 * 1024 * 1024
MAX_IMAGE_DIMENSION = 2048
_MIME = {"png": "image/png", "gif": "image/gif"}


def sprite_key(value: str) -> str:
    """Mirror the browser's NFKD/lowercase/ascii/gender-marker normalization."""
    value = unicodedata.normalize("NFKD", value).lower().replace("♀", "f").replace("♂", "m")
    return re.sub(r"[^a-z0-9]", "", value)


def _identity(name, icon, vendor=False):
    match = _FILE_PATTERN.fullmatch(name) if len(name) <= 255 else None
    if (not match or (icon and match["back"])
            or (match["vendor"] is not None and not icon)
            or bool(match["vendor"]) != vendor):
        return None
    base = sprite_key(match["species"])
    form = sprite_key(match["form"] or "")
    if not base or (match["form"] is not None and not form):
        return None
    key = base + form
    if not KEY_PATTERN.fullmatch(key):
        return None
    role = "icon" if icon else "back" if match["back"] else "front"
    return role, key, match["ext"].lower()


def _valid_header(header, extension):
    """Check encoding and logical dimensions; this is not a full image decoder."""
    if extension == "png":
        if (len(header) < 24 or header[:8] != b"\x89PNG\r\n\x1a\n"
                or header[8:16] != b"\x00\x00\x00\x0dIHDR"):
            return False
        width = int.from_bytes(header[16:20], "big")
        height = int.from_bytes(header[20:24], "big")
    elif extension == "gif":
        if len(header) < 10 or header[:6] not in (b"GIF87a", b"GIF89a"):
            return False
        width = int.from_bytes(header[6:8], "little")
        height = int.from_bytes(header[8:10], "little")
    else:
        return False
    return 0 < width <= MAX_IMAGE_DIMENSION and 0 < height <= MAX_IMAGE_DIMENSION


@dataclass(frozen=True)
class _Stamp:
    device: int
    inode: int
    size: int
    modified_ns: int

    @classmethod
    def from_stat(cls, st):
        return cls(st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns)


@dataclass(frozen=True)
class _Asset:
    directory: tuple[str, ...]
    name: str
    extension: str
    stamp: _Stamp


@contextmanager
def _directory(root, parts):
    """Open an explicit trusted pack path and its fixed children without links.

    The root may be in a system-managed parent (e.g. macOS /var), but the
    checkout itself and every component within it must be real directories.
    Descriptor-relative operations avoid resolving a replacement symlink.
    """
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    descriptors = []
    try:
        descriptors.append(os.open(root, flags))
        for part in parts:
            descriptors.append(os.open(part, flags, dir_fd=descriptors[-1]))
        yield descriptors[-1]
    finally:
        for fd in reversed(descriptors):
            os.close(fd)


def _read(dirfd, name, extension, stamp=None, *, full=False):
    """Read only a regular local file with a matching header and bounded size."""
    fd = None
    try:
        before = os.stat(name, dir_fd=dirfd, follow_symlinks=False)
        if (not stat.S_ISREG(before.st_mode)
                or not 10 <= before.st_size <= MAX_IMAGE_BYTES):
            return None
        # NOFOLLOW rejects swapped-in symlinks; NONBLOCK avoids FIFO hangs.
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dirfd)
        opened = os.fstat(fd)
        current = _Stamp.from_stat(opened)
        if (not stat.S_ISREG(opened.st_mode) or current != _Stamp.from_stat(before)
                or (stamp is not None and current != stamp)):
            return None
        with os.fdopen(fd, "rb") as stream:
            fd = None
            data = stream.read(MAX_IMAGE_BYTES + 1 if full else 24)
            if (full and len(data) != current.size) or not _valid_header(data, extension):
                return None
            if _Stamp.from_stat(os.fstat(stream.fileno())) != current:
                return None
        return data, current
    except (OSError, ValueError):
        return None
    finally:
        if fd is not None:
            os.close(fd)


class SpritePack:
    """Read-only snapshot of an optional local pack, validated again on access.

    Missing packs and unsupported paths produce an empty manifest. A changed
    or deleted selected image is not served until the index is rebuilt.
    """

    def __init__(self, root: Path | str | None = None):
        self._root = Path(os.path.abspath(root)) if root is not None else None
        self._assets = {role: {} for role in ROLES}
        if self._root is None or not all(hasattr(os, x) for x in ("O_DIRECTORY", "O_NOFOLLOW", "O_NONBLOCK")):
            return
        # Ordinary filenames across both icon directories precede vendor
        # fallbacks; never replace an already indexed exact key.
        for parts, icon, vendor in ([(p, i, False) for p, i in _SOURCES]
                                    + [(p, i, True) for p, i in _SOURCES if i]):
            try:
                with _directory(self._root, parts) as directory:
                    self._scan(directory, parts, icon, vendor)
            except OSError:
                # Nothing from a missing, unreadable or symlinked source.
                continue

    def _scan(self, directory, parts, icon, vendor):
        candidates = []
        with os.scandir(directory) as entries:
            for count, entry in enumerate(entries, 1):
                if count > MAX_DIRECTORY_ENTRIES:
                    return  # No nondeterministic partial directory scan.
                identity = _identity(entry.name, icon, vendor)
                if identity and entry.is_file(follow_symlinks=False):
                    role, key, extension = identity
                    candidates.append((role, key, extension != "png", entry.name, extension))
        # PNG first, then lexical filename. Directory precedence gen6 before
        # gen8 for icons; later directories only fill a still-missing exact key.
        for role, key, _, name, extension in sorted(candidates):
            target = self._assets[role]
            if key in target or len(target) >= MAX_KEYS_PER_ROLE:
                continue
            checked = _read(directory, name, extension)
            if checked is not None:
                _, stamp = checked
                target[key] = _Asset(parts, name, extension, stamp)

    def manifest(self):
        return {role: sorted(self._assets[role]) for role in ROLES}

    def read(self, role, key):
        """Return (bytes, MIME) for an indexed exact key, else None."""
        if role not in ROLES or not isinstance(key, str) or not KEY_PATTERN.fullmatch(key):
            return None
        asset = self._assets[role].get(key)
        if asset is None:
            return None
        try:
            with _directory(self._root, asset.directory) as directory:
                checked = _read(directory, asset.name, asset.extension, asset.stamp, full=True)
        except OSError:
            return None
        return (checked[0], _MIME[asset.extension]) if checked is not None else None
