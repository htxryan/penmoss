"""Puts an archived issue's pictures in its note, each where its Linear link was.

Usage: python3 -I place_pictures.py <export dir> <clone> <PEN-n> <note>

<export dir>/out/PEN-n.md is the exported issue, and <export dir>/out/img/PEN-n-<k>.<ext> is
the picture of its k-th uploads.linear.app link. Each picture is attached to the note, then
the link's whole construct (a markdown image, or Linear's <linear-image> line) becomes the
attachment's markdown. Prints one line per picture; exits 1 if any was not placed.
"""

import glob
import json
import os
import re
import subprocess
import sys

P = "/Applications/Penmoss.app/Contents/MacOS/Penmoss"
URL = re.compile(r"https://uploads\.linear\.app/[^)\s\"]+")


def main(export_dir: str, clone: str, issue: str, note: str) -> int:
    def cli(*args: str) -> str:
        done = subprocess.run(
            [P, "--penmoss-cli", *args, "--notebook", clone], capture_output=True, text=True
        )
        if done.returncode != 0:
            raise RuntimeError(f"penmoss {args[0]}: {done.stderr.strip()[:300]}")
        return done.stdout

    links = URL.findall(open(f"{export_dir}/out/{issue}.md", encoding="utf-8").read())
    failed = 0
    for pic in sorted(glob.glob(f"{export_dir}/out/img/{issue}-*")):
        name = os.path.basename(pic)
        k = int(re.match(rf"{issue}-(\d+)\.", name).group(1))
        path = links[k - 1].split("?")[0]
        body = cli("cat", note, "--body")
        found = re.search(
            r"<linear-image>[^\n]*?" + re.escape(path) + r"[^\n]*?</linear-image>", body
        ) or re.search(r"!\[[^\]]*\]\(" + re.escape(path) + r"[^)]*\)", body)
        if not found:
            print(f"{name}: its link isn't in the note", file=sys.stderr)
            failed += 1
            continue
        alt = re.search(r'"alt":"([^"]*)"', found.group(0)) or re.search(
            r"!\[([^\]]*)\]", found.group(0)
        )
        attached = cli("attach", note, pic, "--alt", alt.group(1) if alt else name, "--no-sync")
        markdown = re.search(r"!\[[^\]]*\]\(attachments/[^)]+\)", attached).group(0)
        # attach adds the picture at the end: take it away there, then put it where the link was.
        cli("edit", note, "--replace", markdown, "--with", "", "--scope", "markdown", "--no-sync")
        cli("edit", note, "--replace", found.group(0), "--with", markdown, "--scope", "markdown",
            "--no-sync")
        print(f"{name}: placed")
    return 1 if failed else 0


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    sys.exit(main(*sys.argv[1:]))
