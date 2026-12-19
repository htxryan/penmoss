#!/bin/bash
# emurun.sh <item>... : waits for the Mac's load to drop, boots the emulator, runs the Android scripts, stops the emulator.
R=/private/tmp/claude-501/-Users-redhale-src-penmoss/18519ef3-accc-5675-8e21-6743850dfa45/scratchpad/rec
A=~/Library/Android/sdk/platform-tools/adb
ok=0
for i in $(seq 1 75); do l=$(sysctl -n vm.loadavg | awk '{print $3}'); awk "BEGIN{exit !($l<45)}" && { ok=1; break; }; sleep 60; done
[ $ok = 1 ] || { echo "still busy: load5 $l at $(date)"; exit 0; }
echo "load5 $l at $(date)"
pgrep -f "qemu.*penmoss37" >/dev/null || {
  $HOME/Library/Android/sdk/emulator/emulator -avd penmoss37-ci -port 5584 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > $R/../emu-headless.log 2>&1 &
  EMU=$!
}
sleep 15; $A -s emulator-5584 wait-for-device
until [ "$($A -s emulator-5584 shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 3; done
sleep 150
$R/arun.sh "$@"
[ -n "$EMU" ] && { $A -s emulator-5584 emu kill; sleep 5; kill $EMU 2>/dev/null; }
echo finished
