#!/bin/zsh
# recweb.sh <item> : runs apps/web/test/e2e/_rec_<item>.spec.ts headless, copies the video and results.
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
R=/private/tmp/claude-501/-Users-redhale-src-penmoss/18519ef3-accc-5675-8e21-6743850dfa45/scratchpad/rec
item=$1
mkdir -p $R/$item; rm -f $R/$item/results.jsonl
cd /Users/redhale/src/penmoss/.claude/worktrees/test-393
REC_OUT=$R/$item sh scripts/heavy.sh e2e pnpm --filter @penmoss/web exec playwright test --project=chromium test/e2e/_rec_$item.spec.ts 2>&1 | grep -E "passed|failed|Error:" | head -5
v=$(ls -t apps/web/test-results/e2e-*/_rec_$item-*/video.webm 2>/dev/null | head -1)
[ -n "$v" ] && cp "$v" $R/$item/browser.webm
cat $R/$item/results.jsonl
