#!/bin/zsh
# watch-stack.sh [prs...]: wait until no pending checks, or a real failure; print summary
cd /Users/redhale/src/penmoss/.claude/worktrees/plugin-platform
if [ $# -gt 0 ]; then PRS=($@); else PRS=(403 405 413 414 415 416 417 393 418 419 409 408 412); fi
sleep 60
while true; do
  pending=0; fails=""
  for p in $PRS; do
    js=$(gh pr checks $p --json name,state,bucket,link 2>/dev/null)
    n=$(echo "$js" | jq '[.[]|select(.bucket=="pending")]|length')
    pending=$((pending+n))
    f=$(echo "$js" | jq -r --arg p $p '.[]|select(.bucket=="fail" and .state!="CANCELLED")|"\($p): \(.name)  \(.link)"')
    [ -n "$f" ] && fails="$fails$f"$'\n'
  done
  if [ -n "$fails" ] || [ $pending -eq 0 ]; then break; fi
  sleep 120
done
echo "pending=$pending"; echo "$fails"
for p in $PRS; do printf "%s " $p; gh pr checks $p --json bucket -q '.[].bucket' 2>/dev/null | sort | uniq -c | tr '\n' ' '; echo; done
