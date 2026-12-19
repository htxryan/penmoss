#!/bin/zsh
# recmac.sh <item>... : runs apps/desktop/test/e2e/_rec_<item>.spec.ts in the Tart VM, encodes the frames, copies the results.
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
R=/private/tmp/claude-501/-Users-redhale-src-penmoss/18519ef3-accc-5675-8e21-6743850dfa45/scratchpad/rec
W=/Users/redhale/src/penmoss/.claude/worktrees/test-393
cd $W
for it in "$@"; do
  mkdir -p $R/$it/old; cp $R/$it/mac.mp4 $R/$it/results-mac.jsonl $R/$it/old/ 2>/dev/null
  task desktop:test -- test/e2e/_rec_$it.spec.ts --retries=0 > $R/$it/vm.log 2>&1
  echo "== $it exit $?"
  d=$(ls -d test-results/vm/test-results/_rec_$it-record-* 2>/dev/null | head -1)
  if [ -z "$d" ]; then echo "no results for $it"; tail -5 $R/$it/vm.log; continue; fi
  rm -rf "${R:?}/${it:?}/mac1"; cp -R "$d" $R/$it/mac1
  node .claude/skills/sizzle-reel/scripts/encode-mac-frames.mjs $R/$it/mac1/frames $R/$it/mac.mp4 2>&1 | tail -1
  cp $R/$it/mac1/results.jsonl $R/$it/results-mac.jsonl
  grep -v '"ok":true' $R/$it/results-mac.jsonl
done
echo done
