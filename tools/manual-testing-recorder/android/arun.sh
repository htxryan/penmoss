#!/bin/bash
# arun.sh <item>... : runs a_<item>.py on the emulator, one after another, keeping the last run's results.
R=/private/tmp/claude-501/-Users-redhale-src-penmoss/18519ef3-accc-5675-8e21-6743850dfa45/scratchpad/rec
A=~/Library/Android/sdk/platform-tools/adb
cd $R
for it in "$@"; do
  mkdir -p $it/old
  mv $it/$it-android* $it/old/ 2>/dev/null; rm -f $it/fail-*
  [ -f $it/results.jsonl ] && { grep -v '"A"' $it/results.jsonl > $it/r.tmp; mv $it/r.tmp $it/results.jsonl; }
  $A -s emulator-5584 shell "rm -f /sdcard/$it-android-*.mp4"
  REC_OUT=$R/$it python3 -u a_$it.py > $it/a-run.log 2>&1; echo "== $it exit $?"
  grep '^{' $it/a-run.log | grep -v '"ok": true' | cut -c1-250
  $A -s emulator-5584 shell pkill -f uiautomator; $A -s emulator-5584 shell pkill screenrecord
done
echo done
