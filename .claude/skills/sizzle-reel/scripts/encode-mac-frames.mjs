#!/usr/bin/env node
/**
 * Encode CDP screencast frames (`stamps.json` + `00000.jpg`...) captured in the
 * Tart macOS VM into a constant-30fps H.264 MP4 for Penmoss sizzle reels.
 *
 * Usage:
 *   node .claude/skills/sizzle-reel/scripts/encode-mac-frames.mjs <frames-dir> <out.mp4>
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const [framesArg, outArg] = process.argv.slice(2);
if (!framesArg || !outArg) {
  console.error('Usage: encode-mac-frames.mjs <frames-dir> <out.mp4>');
  process.exit(1);
}

const framesDir = resolve(framesArg);
const outFile = resolve(outArg);
mkdirSync(dirname(outFile), { recursive: true });

const stamps = JSON.parse(readFileSync(join(framesDir, 'stamps.json'), 'utf8'));
if (!Array.isArray(stamps) || stamps.length === 0) {
  console.error(`No frames found in ${join(framesDir, 'stamps.json')}`);
  process.exit(1);
}

const escapeSingle = (p) => p.replaceAll("'", "'\\''");
const lines = [];
for (let i = 0; i < stamps.length; i += 1) {
  const entry = stamps[i];
  const file = join(framesDir, entry.file);
  const next = stamps[i + 1];
  const rawDt = next ? next.ts - entry.ts : 0.8;
  const dt = Math.max(0.03, Math.min(2.5, Number.isFinite(rawDt) ? rawDt : 0.05));
  lines.push(`file '${escapeSingle(file)}'`);
  lines.push(`duration ${dt.toFixed(4)}`);
}
const lastFile = join(framesDir, stamps[stamps.length - 1].file);
lines.push(`file '${escapeSingle(lastFile)}'`);

const concatPath = join(dirname(outFile), 'mac-concat.txt');
writeFileSync(concatPath, `${lines.join('\n')}\n`);

execFileSync(
  'ffmpeg',
  [
    '-y',
    '-v',
    'error',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    concatPath,
    '-vf',
    'fps=30,format=yuv420p',
    '-c:v',
    'libx264',
    '-crf',
    '18',
    '-preset',
    'medium',
    outFile,
  ],
  { stdio: 'inherit' },
);

const dur = execFileSync(
  'ffprobe',
  [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    outFile,
  ],
  { encoding: 'utf8' },
).trim();
console.log(`Encoded ${stamps.length} frames -> ${outFile} (${dur}s)`);
