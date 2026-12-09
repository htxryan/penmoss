#!/bin/bash
# Imports exported Linear issues into Ryan's Personal notebook (penmoss-linear-cleanup skill).
# Usage: import.sh <export dir> [clone]
#   <export dir>/out/PEN-<n>.md     line 1 the title, then the note's body
#   <export dir>/out/img/PEN-<n>-<k>.<ext>  the picture of its k-th Linear link, put in its place
# Notes go to Penmoss/Linear Archive/<Done|Canceled|Duplicate>, by the file's Status row.
# <export dir>/imported.txt logs what is in, so a second run skips it.
set -u
dir=${1:?usage: import.sh <export dir> [clone]}
clone=${2:-personal-agent}
P=/Applications/Penmoss.app/Contents/MacOS/Penmoss
here=$(cd "$(dirname "$0")" && pwd)
cli() { "$P" --penmoss-cli "$@" --notebook "$clone"; }
for sub in Done Canceled Duplicate; do cli mkdir -p "Penmoss/Linear Archive/$sub" >/dev/null; done
touch "$dir/imported.txt"
failed=0
for f in "$dir"/out/PEN-*.md; do
  id=$(basename "$f" .md)
  grep -qx "$id" "$dir/imported.txt" && continue
  title=$(head -1 "$f")
  status=$(grep -m1 '^| Status |' "$f" | sed 's/^| Status | *//; s/ *|$//')
  case "$status" in Canceled*) sub=Canceled ;; Duplicate*) sub=Duplicate ;; *) sub=Done ;; esac
  if ! note=$(tail -n +3 "$f" | cli new "$id: $title" - --folder "Penmoss/Linear Archive/$sub" --no-sync --json |
    python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])'); then
    echo "FAILED $id" >&2; failed=$((failed + 1)); continue
  fi
  # Each picture goes where its Linear link was.
  if ls "$dir"/out/img/"$id"-* >/dev/null 2>&1; then
    python3 -I "$here/place_pictures.py" "$dir" "$clone" "$id" "$note" >/dev/null ||
      echo "PICTURES NOT ALL PLACED $id ($note)" >&2
  fi
  echo "$id" >> "$dir/imported.txt"
done
"$P" --penmoss-cli notebook sync "$clone"
echo "imported: $(wc -l < "$dir/imported.txt"), failed this run: $failed"
