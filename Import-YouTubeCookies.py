"""Validate a local Netscape cookie export and retain only YouTube domains.

Cookie contents are never printed. This script does not read browser databases.
"""
import argparse
import http.cookiejar
import os
from pathlib import Path


def import_cookies(source: Path, destination: Path) -> int:
    text = source.read_text(encoding="utf-8-sig")
    if not text.startswith(("# Netscape HTTP Cookie File", "# HTTP Cookie File")):
        raise ValueError("Export cookies in Netscape format first.")
    retained = []
    login_names = set()
    for line in text.splitlines():
        if not line or (line.startswith("#") and not line.startswith("#HttpOnly_")):
            continue
        columns = line.split("\t")
        if len(columns) != 7:
            raise ValueError("The cookie export contains an invalid Netscape row.")
        domain = columns[0].removeprefix("#HttpOnly_").lstrip(".").lower()
        if domain == "youtube.com" or domain.endswith(".youtube.com"):
            if columns[1] not in {"TRUE", "FALSE"} or columns[3] not in {"TRUE", "FALSE"}:
                raise ValueError("The cookie export contains invalid flags.")
            int(columns[4])
            retained.append(line)
            login_names.add(columns[5])
    if not retained:
        raise ValueError("The export contains no YouTube cookies.")
    if not login_names.intersection({"SAPISID", "__Secure-1PAPISID", "__Secure-3PAPISID", "LOGIN_INFO", "SID"}):
        raise ValueError("No YouTube login cookie was found. Sign into YouTube before exporting.")
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(destination.name + ".importing")
    try:
        with temporary.open("w", encoding="utf-8", newline="") as output:
            output.write("# Netscape HTTP Cookie File\r\n")
            output.write("# YouTube only; keep this file private.\r\n")
            output.write("\r\n".join(retained) + "\r\n")
        # Parse before replacing any working cookie file.
        jar = http.cookiejar.MozillaCookieJar(str(temporary))
        jar.load(ignore_discard=True, ignore_expires=True)
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)
    return len(retained)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--destination", type=Path, default=Path(__file__).parent / "Private" / "youtube-cookies.txt")
    arguments = parser.parse_args()
    try:
        count = import_cookies(arguments.source, arguments.destination)
    except (OSError, ValueError, http.cookiejar.LoadError):
        print("Import failed. Use a readable Netscape export from a signed-in YouTube page.")
        raise SystemExit(1)
    print(f"Imported {count} YouTube cookies. Cookie values were not displayed.")


if __name__ == "__main__":
    main()
