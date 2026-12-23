// Builds native/minimize.m, which minimizes the Mac app's windows without a Dock item, into
// dist/native/minimize.node: one universal binary, as the owner check is (build-auth-helper.mjs).
// electron-builder ships it in Contents/Resources/native/minimize.node, signed with the app.
//
// Its only header beyond macOS's own is Node-API's, which comes with Node (`include/node`).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(desktop, 'native', 'minimize.m');
const ADDON = join(desktop, 'dist', 'native', 'minimize.node');
const MIN_MACOS = '12.0';

export function buildMinimizeAddon() {
  if (process.platform !== 'darwin') {
    throw new Error('The minimize addon (native/minimize.m) builds only on macOS.');
  }
  const headers = join(dirname(process.execPath), '..', 'include', 'node');
  if (!existsSync(join(headers, 'node_api.h'))) {
    throw new Error(`No node_api.h in ${headers}: this Node was installed without its headers.`);
  }
  mkdirSync(dirname(ADDON), { recursive: true });
  execFileSync(
    'xcrun',
    [
      'clang',
      ...['-arch', 'arm64', '-arch', 'x86_64', `-mmacosx-version-min=${MIN_MACOS}`],
      ...['-O2', '-Wall', '-Wextra', '-Wno-unused-parameter', '-Werror', '-fobjc-arc'],
      ...['-bundle', '-undefined', 'dynamic_lookup', '-framework', 'Cocoa'],
      ...['-I', headers, SOURCE, '-o', ADDON],
    ],
    { stdio: 'inherit' },
  );
  console.log(`[penmoss] minimize addon built: ${ADDON}`);
  return ADDON;
}
