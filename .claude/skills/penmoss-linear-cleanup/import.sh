#!/bin/bash
# Imports exported Linear issues into Ryan's Personal notebook (penmoss-linear-cleanup skill).
# Usage: import.sh <export dir> [clone]
#   <export dir>/out/PEN-<n>.md     line 1 the title, then the note's body
#   <export dir>/out/img/PEN-<n>-*  its pictures, attached under "## Pictures"
# Notes go to Penmoss/Linear Archive/<Done|Canceled|Duplicate>, by the file's Status row.
# <export dir>/imported.txt logs what is in, so a second run skips it.
set -u
dir=${1:?usage: import.sh <export dir> [clone]}
clone=${2:-personal-agent}
P=/Applications/Penmoss.app/Contents/MacOS/Penmoss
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
  imgs=$(ls "$dir"/out/img/"$id"-* 2>/dev/null)
  body=$(tail -n +3 "$f"; [ -n "$imgs" ] && printf '\n## Pictures\n')
  if ! note=$(printf '%s\n' "$body" | cli new "$id: $title" - --folder "Penmoss/Linear Archive/$sub" --no-sync --json |
    python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])'); then
    echo "FAILED $id" >&2; failed=$((failed + 1)); continue
  fi
  for img in "$dir"/out/img/"$id"-*; do
    [ -e "$img" ] || continue
    cli attach "$note" "$img" --heading Pictures --no-sync >/dev/null || echo "PICTURE FAILED $img" >&2
  done
  echo "$id" >> "$dir/imported.txt"
done
"$P" --penmoss-cli notebook sync "$clone"
echo "imported: $(wc -l < "$dir/imported.txt"), failed this run: $failed"
