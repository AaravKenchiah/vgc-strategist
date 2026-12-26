"""Pre-publication local index check. Report paths/categories, never matched values."""
import argparse
import re
import subprocess
from pathlib import PurePosixPath

SIGNATURES = {
    "AWS access key ID": re.compile(rb"(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])"),
    "private key": re.compile(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----"),
    "GitHub access token": re.compile(rb"(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})"),
    "API token": re.compile(rb"(?<![A-Za-z0-9])sk-(?:proj-|live-|ant-)?[A-Za-z0-9_-]{20,}"),
    "AWS secret/session literal": re.compile(
        rb"(?im)^\s*(?:export\s+)?(?:aws_secret_access_key|aws_session_token)"
        rb"\s*[:=]\s*[\"']?[A-Za-z0-9/+=_-]{32,}(?:[\"']?\s*$)"
    ),
}


def reasons(path, content):
    """High-confidence credential signatures and intentionally private file paths."""
    p = PurePosixPath(path)
    name = p.name.lower()
    private = (
        any(part.lower() in {".aws", ".ssh"} for part in p.parts)
        or (p.parts[:1] == (".local",))
        or (name.startswith(".env") and name != ".env.example")
        or name in {"credentials.json", "secrets.json"}
        or p.suffix.lower() in {".pem", ".key", ".p12", ".pfx", ".zip", ".bundle", ".tfstate"}
        or ".tfstate." in name
        or (len(p.parts) >= 3 and p.parts[:2] in {("data", "raw"), ("data", "processed")} and name != ".gitkeep")
        or (name.startswith("review-model") and name.endswith(".json"))
        or (name.startswith("gen") and "vgc" in name and name.endswith(".html"))
    )
    result = ["private file path"] if private else []
    result.extend(label for label, pattern in SIGNATURES.items() if pattern.search(content))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    process = subprocess.run(["git", "ls-files", "--cached", "-z"], check=True, capture_output=True)
    paths = process.stdout.split(b"\0")
    count = flags = 0
    for path in sorted(set(paths) - {b""}):
        name = path.decode("utf-8", errors="surrogateescape")
        try:
            # Inspect staged/index blob rather than worktree branch changes. No raw values are logged.
            data = subprocess.run(["git", "show", ":" + name], check=True, capture_output=True).stdout
        except subprocess.CalledProcessError:
            print(f"Cannot inspect index path: {name!r}")
            flags += 1
            continue
        count += 1
        for label in reasons(name, data):
            print(f"{name!r}: {label}")
            flags += 1
    print(f"Public repository index audit: {count} files, {flags} flags.")
    return 1 if flags else 0


if __name__ == "__main__":
    raise SystemExit(main())
