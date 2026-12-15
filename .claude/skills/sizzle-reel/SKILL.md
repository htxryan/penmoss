---
name: sizzle-reel
description: Record, compose, and visually self-review a polished 1080p multi-platform Penmoss sizzle reel video (Mac, Android, Browser/Web, and optional Agent MCP/CLI previews) in Penmoss's dark-forest showcase style. Use whenever asked to record a sizzle reel, feature showcase video, or multi-platform demo video for Penmoss features or fixes.
---

# Recording a Penmoss Sizzle Reel

Produce a tight, 45–75 second 1920×1080 showcase video (`H.264`, `yuv420p`, `30 fps`, `+faststart`) combining real captures from Browser, Mac, Android, and optional Agent MCP/CLI outputs, framed with Penmoss's dark-forest title cards, subtle platform pill overlays, a phone bezel callout backdrop, and smooth `0.35s` crossfades.

## Rules (never break these)

1. **No windows ever open on Ryan's Mac (W10).**
   - Browser runs headless Chromium via `task e2e` (never `--headed`, `--ui`, or `--debug`).
   - Mac runs inside the Tart VM (`penmoss-test`) via `task desktop:test` (never launch Electron on the host).
   - Android runs headless via `-no-window` on `penmoss37-ci` and kills the emulator in `trap cleanup EXIT`.
2. **Keep the repository spotless.**
   - Store all scratch scripts, raw clips, cards, frames, and intermediate segments outside the repo (session scratchpad or `/tmp/sizzle-<slug>`).
   - Delete every temporary recording spec (`apps/web/test/e2e/_sizzle_*.spec.ts`, `apps/desktop/test/e2e/_sizzle_*.spec.ts`, `apps/android/.../Sizzle*Test.kt`) immediately after capture (always use `trap cleanup EXIT` or `; rm -f ...`). Verify `git status -s` is completely empty before finishing.
3. **Real builds, real captures only.**
   - Never mock UI, fabricate screenshots, or hand-draw fake app frames. Every clip and preview comes from the live app, VM, emulator, or installed CLI/MCP binary.
4. **Visually self-review before handing off.**
   - Inspect extracted frames from every raw clip to set exact trim points, then inspect 8–10 frames across every chapter of the final `.mp4` before sending the link to Ryan.

## 1. Storyboard & Pacing

Plan 3–4 showcase chapters plus Intro and Outro (~45–75s total):

- **Seed realistic data before recording** so clips jump straight into rich UI instead of empty-state setup.
- **Hold key states for 1.2–1.8s** (dialogs, live chart updates, conflict banners, inspector tabs, confirmations) so a viewer can read them comfortably.
- **Contrast themes when natural** (e.g. Dark mode on Browser, Light mode on Mac, Dark mode on Android) to show full palette parity.
- **Title Case** on every card title, pill, chip, and UI label, matching `docs/ux-conventions.md`.

## 2. Capture Raw Clips

Create a scratch directory outside the repo (e.g. `OUT="/tmp/sizzle-<slug>"` or the session scratchpad) and capture only the surfaces relevant to the feature.

### A. Browser / Web (`browser.webm`, 1440×900)

Write a temporary Playwright spec `apps/web/test/e2e/_sizzle_<slug>.spec.ts` using `./fixtures`:

```ts
import { copyFileSync } from 'node:fs';
import { expect, test } from './fixtures';

test.use({
  viewport: { width: 1440, height: 900 },
  colorScheme: 'dark',
  video: { mode: 'on', size: { width: 1440, height: 900 } },
  seed: {/* folders, notes, pages, or bases to pre-populate */},
});

test('record browser sizzle clip', async ({ page }) => {
  test.setTimeout(90_000);
  const pause = (ms: number) => page.waitForTimeout(ms);
  // Drive the user journey with 600–1600ms pauses on every key moment
  // ...
  await pause(1200);
});
```

Run headless and immediately copy out the video and delete the temporary spec:

```bash
task e2e -- test/e2e/_sizzle_<slug>.spec.ts
VID=$(find apps/web/test-results -name 'video.webm' -print -quit)
cp "$VID" "$OUT/browser.webm"
rm -f apps/web/test/e2e/_sizzle_<slug>.spec.ts
```

### B. Penmoss for Mac (`mac.mp4`, 1440×900 in Tart VM)

Write a temporary Electron spec `apps/desktop/test/e2e/_sizzle_<slug>.spec.ts` using `./support`:

- Size the window to `1440×900`: `await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });`.
- If the flow uses `Open In` (Finder/editor), stub `shell.openPath` via `app.evaluate` so Finder does not steal focus inside the VM.
- Record frames with CDP `Page.startScreencast` right before the first visible beat and save `stamps.json` into `testInfo.outputDir/frames`:

```ts
const framesDir = join(testInfo.outputDir, 'frames');
mkdirSync(framesDir, { recursive: true });
const cdp = await page.context().newCDPSession(page);
const stamps: { file: string; ts: number }[] = [];
let frameIndex = 0;
cdp.on('Page.screencastFrame', (ev) => {
  const file = `${String(frameIndex++).padStart(5, '0')}.jpg`;
  writeFileSync(join(framesDir, file), Buffer.from(ev.data, 'base64'));
  stamps.push({ file, ts: ev.metadata.timestamp ?? Date.now() / 1000 });
  void cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => undefined);
});
await cdp.send('Page.startScreencast', {
  format: 'jpeg',
  quality: 92,
  maxWidth: 1440,
  maxHeight: 900,
});
// ... run actions with pauses ...
await cdp.send('Page.stopScreencast');
writeFileSync(join(framesDir, 'stamps.json'), JSON.stringify(stamps));
```

Run inside the Tart VM, delete the temp spec, and encode the frames to 30fps `mac.mp4`:

```bash
task desktop:test -- test/e2e/_sizzle_<slug>.spec.ts
rm -f apps/desktop/test/e2e/_sizzle_<slug>.spec.ts
FRAMES_DIR=$(dirname "$(find test-results/vm -name stamps.json -print -quit)")
node .claude/skills/sizzle-reel/scripts/encode-mac-frames.mjs "$FRAMES_DIR" "$OUT/mac.mp4"
```

### C. Penmoss for Android (`android.mp4`, 1080×2400 on headless emulator)

Write a temporary instrumented test `apps/android/app/src/androidTest/java/app/penmoss/.../Sizzle<Slug>Test.kt`:

- **Never use `createComposeRule()`** — Espresso's `InputManager.getInstance()` crashes on the API 37 emulator (`penmoss37-ci`).
- Always use `ActivityScenario.launch(ComponentActivity::class.java)` (or the target Activity) + `activity.setContent { PenmossTheme(dark = true) { ... } }` + Penmoss's **`OnScreen(scenario)`** helper (`app.penmoss.analytics.OnScreen`).
- `OnScreen.dialogText(text)` and `OnScreen.dialogTap(text)` scan every active window (including dialogs and sheets). If a label appears both as a non-clickable header and a chip, tap a unique label or `testTag` (`screen.tap("myTag")`).
- For `PluginPage` WebViews, pass real dark theme tokens in `ToEditor.Theme(darkTheme, "dark")` and set `wv.setBackgroundColor(Color.parseColor("#141815"))` so startup frames match the dark theme.

Build, boot the headless emulator, record with `screenrecord`, pull `android.mp4`, and always clean up in `EXIT`:

```bash
set -euo pipefail
export JAVA_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
ADB="$ANDROID_HOME/platform-tools/adb"
EMU="$ANDROID_HOME/emulator/emulator"
TEST_FILE="apps/android/app/src/androidTest/java/app/penmoss/.../Sizzle<Slug>Test.kt"

cleanup() {
  "$ADB" -s emulator-5584 emu kill >/dev/null 2>&1 || true
  rm -f "$TEST_FILE"
}
trap cleanup EXIT

(cd apps/android && ./gradlew :app:assembleDebug :app:assembleDebugAndroidTest --quiet)

"$EMU" -avd penmoss37-ci -port 5584 -no-window -no-audio -no-boot-anim -no-snapshot-save -gpu swiftshader_indirect >/tmp/emu-sizzle.log 2>&1 &
"$ADB" -s emulator-5584 wait-for-device
for i in $(seq 1 90); do
  boot=$("$ADB" -s emulator-5584 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')
  [ "$boot" = "1" ] && break
  sleep 1
done
sleep 3
"$ADB" -s emulator-5584 shell settings put global window_animation_scale 1
"$ADB" -s emulator-5584 shell settings put global transition_animation_scale 1
"$ADB" -s emulator-5584 shell settings put global animator_duration_scale 1
"$ADB" -s emulator-5584 shell cmd uimode night yes || true
# Push any seed files to /data/local/tmp/ here if needed
"$ADB" -s emulator-5584 install -r -t apps/android/app/build/outputs/apk/debug/app-debug.apk
"$ADB" -s emulator-5584 install -r -t apps/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk

"$ADB" -s emulator-5584 shell "rm -f /sdcard/android-sizzle.mp4 && screenrecord --bit-rate 8000000 --time-limit 35 /sdcard/android-sizzle.mp4" &
REC_PID=$!
sleep 1
# Note: debug builds add the ".debug" suffix -> app.penmoss.debug.test
"$ADB" -s emulator-5584 shell am instrument -w -e class app.penmoss.<pkg>.Sizzle<Slug>Test app.penmoss.debug.test/androidx.test.runner.AndroidJUnitRunner
sleep 1
"$ADB" -s emulator-5584 shell 'for p in $(pidof screenrecord); do kill -2 "$p" 2>/dev/null || true; done' || true
wait $REC_PID || true
sleep 2
"$ADB" -s emulator-5584 pull /sdcard/android-sizzle.mp4 "$OUT/android.mp4"
```

### D. Optional Agent MCP & CLI / Dual-Theme Previews

For features with CLI or MCP tooling, capture real outputs from the installed app binary (`/Applications/Penmoss.app/Contents/Helpers/Penmoss CLI.app/Contents/MacOS/Penmoss --penmoss-cli`) or `pnpm` CLI:

- Save real JSON/CSV command outputs for the terminal panel.
- For Pages or visual outputs, capture both `dark` and `light` `preview_page` PNGs (`errors: 0 · blocked: 0`).
- Embed them in a `splitShowcase` segment in the manifest (the composer renders preview images at `width: 100%; height: auto` — never `object-fit: cover` — so edges are never cropped).

## 3. Inspect Raw Clips for Exact Trim Points

Before stitching, extract frames from each raw clip and inspect them with your image reader to cut out startup blank screens, first-run dialogs, and Android home-screen returns:

```bash
mkdir -p "$OUT/inspect"
for t in 0.5 1.5 2.5 4.0 8.0; do
  ffmpeg -y -v error -ss "$t" -i "$OUT/browser.webm" -frames:v 1 "$OUT/inspect/browser-${t}s.png"
done
for t in 0.5 1.2 2.5 5.0; do
  ffmpeg -y -v error -ss "$t" -i "$OUT/mac.mp4" -frames:v 1 "$OUT/inspect/mac-${t}s.png"
done
for t in 4.0 6.5 8.0 22.0 24.5; do
  ffmpeg -y -v error -ss "$t" -i "$OUT/android.mp4" -frames:v 1 "$OUT/inspect/android-${t}s.png"
done
```

Note the exact `trimStart` (and `duration` if trimming the tail) for each clip.

## 4. Compose the 1080p Sizzle Reel

Write a JSON manifest in `$OUT/manifest.json` and run the reusable composer:

```bash
node .claude/skills/sizzle-reel/scripts/compose.mjs "$OUT/manifest.json"
```

### Manifest Schema

```json
{
  "workDir": "/tmp/sizzle-example",
  "output": "/path/to/example-sizzle-reel.mp4",
  "fadeDuration": 0.35,
  "segments": [
    {
      "type": "intro",
      "duration": 2.8,
      "pill": "Penmoss · Feature Showcase",
      "title": "Feature Name",
      "subtitle": "Two crisp lines explaining what shipped<br/>and why it matters.",
      "chips": [
        { "label": "App.jsx", "tone": "green" },
        { "label": "penmoss.data", "tone": "green" },
        { "label": "penmoss.chat.send()", "tone": "blue" },
        { "label": "read_page_data" }
      ]
    },
    {
      "type": "chapter",
      "duration": 2.0,
      "kicker": "01 / Browser & Web App",
      "title": "Short Chapter Headline",
      "body": "One sentence with <span class=\"mono accent\">code tokens</span> and <span class=\"hi\">UI Names</span>."
    },
    {
      "type": "desktopClip",
      "input": "/tmp/sizzle-example/browser.webm",
      "trimStart": 2.4,
      "overlayTag": "BROWSER · PENMOSS WEB",
      "overlaySub": "Key Beat 1 · Key Beat 2 · Key Beat 3"
    },
    {
      "type": "splitShowcase",
      "duration": 5.5,
      "pill": "Live Build · MCP & CLI",
      "terminalTitle": "/Applications/Penmoss.app",
      "terminalLinesHtml": "<span class=\"cmd\">$ penmoss ...</span>\n...",
      "rightTitleHtml": "<span class=\"mono accent\">preview_page</span> · Real Renders",
      "previews": [
        {
          "label": "theme: \"dark\"",
          "status": "errors: 0 · blocked: 0",
          "image": "/tmp/sizzle-example/preview-dark.png"
        },
        {
          "label": "theme: \"light\"",
          "status": "errors: 0 · blocked: 0",
          "image": "/tmp/sizzle-example/preview-light.png"
        }
      ],
      "toolCards": [
        { "title": "read_page_data / write_page_data", "body": "One-sentence summary." },
        { "title": "penmoss page data --csv", "body": "One-sentence summary." }
      ],
      "footerHtml": "<strong>Zero network</strong> · Concise takeaway line."
    },
    {
      "type": "androidClip",
      "input": "/tmp/sizzle-example/android.mp4",
      "trimStart": 7.8,
      "duration": 16.4,
      "pill": "Penmoss for Android",
      "title": "Offline React WebView.<br/>Native Compose UI.",
      "bullets": [
        { "lead": "Zero-Network Runtime", "text": "Concise mobile parity detail." },
        { "lead": "Native Material 3 Dialogs", "text": "Concise native UI detail." },
        { "lead": "Conflict-Free CRDT Sync", "text": "Concise cross-device detail." }
      ]
    },
    {
      "type": "outro",
      "duration": 3.2,
      "pill": "Shipped Everywhere",
      "title": "Every Surface. One Engine.",
      "cards": [
        { "title": "Mac, Web & Relay", "body": "Concise summary." },
        { "title": "Android App", "body": "Concise summary." },
        { "title": "CLI & MCP Agents", "body": "Concise summary." }
      ]
    }
  ]
}
```

Segment options:

- Every clip segment supports optional `trimStart` (seconds) and `duration` (seconds).
- `desktopClip` scales 1440×900 (or any aspect ratio) cleanly into 1920×1080 on `#111513` with a bottom-right dark pill badge.
- `androidClip` re-encodes to constant 30fps first so seeking lands accurately, then scales the phone video to `436×970` inside the `158:45 456×990` phone bezel on the 1920×1080 dark-forest callout backdrop.
- Chip tones: `"green"`, `"blue"`, `"red"`, or omitted (neutral).

## 5. Mandatory Visual Self-Review

Never hand off a video without visually inspecting frames from the final rendered `.mp4`:

```bash
mkdir -p "$OUT/review"
DUR=$(ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$FINAL")
for i in 0 1 2 3 4 5 6 7 8 9; do
  t=$(node -e "console.log(((($i + 0.4) / 10) * $DUR).toFixed(2))")
  ffmpeg -y -v error -ss "$t" -i "$FINAL" -frames:v 1 "$OUT/review/frame-${i}-${t}s.png"
done
```

Open every extracted review frame with your image reader and verify:

- Zero blank/black frames, startup wizards, or Android home-screen flashes.
- Zero cropped preview thumbnails, clipped headings, or overflowing terminal lines.
- Phone video sits centered inside its bezel with crisp edges.
- Bottom-right pill overlays don't obscure critical dialog buttons.
- Every card uses Title Case, clean spacing, and accurate numbers/copy matching the real build.

If any frame has a defect, fix the manifest or trim points, re-run `compose.mjs`, and re-verify the affected frame.

## 6. Clean Up & Deliver

1. Confirm `git status -s` in the repo is completely empty (no temp specs, no scratch files).
2. Confirm no stray emulator is left running (`$ANDROID_HOME/platform-tools/adb devices`).
3. Present the final video with a clickable `file://` link, total duration, and a concise chapter-by-chapter summary.
