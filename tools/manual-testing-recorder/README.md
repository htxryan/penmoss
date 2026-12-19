# Manual testing recorder (parked, do not merge)

This is the temporary harness behind the stack's manual testing guide, kept on this branch so the work can resume after the pause on 19 Dec 2026. It is not part of the product.

- **Guide:** https://claude.ai/artifact/9XxtuobaKPhGWqeWwB6htY. `guide/index.html` is its source. Its database holds:
  - `checks/<id>` as `{M, A, B, note, at}`
  - `videos/<item>` as `{asset, summary}`, where `asset` is a bare hex id
  - `bugs/bNN`
- **Specs:**
  - Browser: `apps/web/test/e2e/_rec*.ts`, run with `recweb.sh <item>`, headless.
  - Mac: `apps/desktop/test/e2e/_rec*`, run with `recmac.sh <item>`, in the Tart VM.
- **Android driver:** `android/adrv.py` drives the debug app over adb on the headless emulator `emulator-5584` (AVD penmoss37-ci). Pop-up menus are read with `uiautomator dump --windows`. `a_<item>.py` is one feature's run, `arun.sh <item>…` runs several, and `emurun.sh` waits for a quiet Mac, then boots the emulator and runs them.
  - Setup uses `apps/android/app/src/androidTest/java/app/penmoss/RecSetupTest.kt`. `seed-android.bundle` is pushed to `/data/local/tmp/seed.bundle` and copied in with `run-as`.
- **Compose:** `compose.py <dir> "<Title>" "<keys · PR>"` builds one item's 1080p video: a title card, then the Browser, Mac and Android parts.
- **Paths:** the scripts hard-code the old scratch folder. Copies of it, with the raw recordings, are in `~/Documents/penmoss-manual-testing-2026-12-19/scratchpad` on Ryan's Mac.
- **Left to record:** the Android parts of Search, Layout, Editing, Templates, Markdown and Built-ins.
- **Load:** the emulator needs the Mac's load average under about 40.
- **When finished:** delete this folder, the `_rec*` specs, `apps/relay/test/hold/` and `RecSetupTest.kt`.
