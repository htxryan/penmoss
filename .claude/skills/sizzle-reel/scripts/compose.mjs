#!/usr/bin/env node
/**
 * Compose a 1920x1080 H.264 (+faststart) Penmoss sizzle reel from a JSON manifest.
 * Renders Penmoss's dark-forest title cards, transparent platform overlays,
 * split-screen CLI/MCP + preview cards, and phone-bezel Android backdrops via
 * headless Playwright, then stitches all segments with ffmpeg xfade transitions.
 *
 * Usage:
 *   node .claude/skills/sizzle-reel/scripts/compose.mjs <manifest.json>
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const manifestArg = process.argv[2];
if (!manifestArg) {
  console.error('Usage: compose.mjs <manifest.json>');
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');
const require = createRequire(import.meta.url);
const { chromium } = require(join(repoRoot, 'apps/web/node_modules/@playwright/test'));

const manifest = JSON.parse(readFileSync(resolve(manifestArg), 'utf8'));
const workDir = resolve(manifest.workDir);
const output = resolve(manifest.output);
const fadeDuration = typeof manifest.fadeDuration === 'number' ? manifest.fadeDuration : 0.35;
const segments = Array.isArray(manifest.segments) ? manifest.segments : [];
if (segments.length === 0) {
  console.error('Manifest must include at least one segment.');
  process.exit(1);
}

const cardsDir = join(workDir, 'cards');
const segsDir = join(workDir, 'segs');
mkdirSync(cardsDir, { recursive: true });
mkdirSync(segsDir, { recursive: true });
mkdirSync(dirname(output), { recursive: true });

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1920px; height: 1080px; overflow: hidden;
    background: radial-gradient(1200px 700px at 20% 15%, #1c2821 0%, #111513 60%, #0c0f0e 100%);
    color: #eef2ef;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif;
    display: flex; align-items: center; justify-content: center;
  }
  .mono { font-family: "SF Mono", Menlo, ui-monospace, monospace; }
  .accent { color: #8be0aa; }
  .hi { color: #eef2ef; }
  .pill {
    display: inline-flex; align-items: center; gap: 10px;
    padding: 8px 18px; border-radius: 999px;
    background: rgba(63, 145, 96, 0.16);
    border: 1px solid rgba(93, 189, 130, 0.35);
    color: #7cd49c; font-size: 20px; font-weight: 600; letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .chip {
    display: inline-block; padding: 6px 16px; border-radius: 8px;
    background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.16);
    color: #d8e2dc; font-size: 22px; font-weight: 600;
  }
  .chip.green {
    background: rgba(63, 145, 96, 0.18); border-color: rgba(93, 189, 130, 0.4); color: #8be0aa;
  }
  .chip.blue {
    background: rgba(66, 135, 245, 0.16); border-color: rgba(110, 168, 254, 0.4); color: #9ec5fe;
  }
  .chip.red {
    background: rgba(220, 76, 76, 0.16); border-color: rgba(240, 102, 102, 0.45); color: #ff9c9c;
  }
`;

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function introHtml(seg) {
  const chips = (seg.chips ?? [])
    .map((c) => {
      const label = typeof c === 'string' ? c : c.label;
      const tone = typeof c === 'object' && c.tone ? ` ${esc(c.tone)}` : '';
      return `<span class="chip${tone} mono">${esc(label)}</span>`;
    })
    .join('');
  return `<!doctype html><html><head><style>${BASE_CSS}
    .wrap { text-align: center; max-width: 1460px; padding: 60px; }
    h1 { font-size: 86px; font-weight: 700; letter-spacing: -0.03em; margin: 28px 0 22px; line-height: 1.07; }
    p { font-size: 32px; color: #9eb0a5; line-height: 1.45; max-width: 1180px; margin: 0 auto 44px; }
    .chips { display: flex; justify-content: center; gap: 14px; flex-wrap: wrap; }
  </style></head><body><div class="wrap">
    <div class="pill">${esc(seg.pill ?? 'Penmoss · Feature Showcase')}</div>
    <h1>${seg.title}</h1>
    <p>${seg.subtitle ?? ''}</p>
    ${chips ? `<div class="chips">${chips}</div>` : ''}
  </div></body></html>`;
}

function chapterHtml(seg) {
  return `<!doctype html><html><head><style>${BASE_CSS}
    .wrap { max-width: 1380px; width: 100%; padding: 80px; }
    .num { font-size: 24px; color: #7cd49c; letter-spacing: 0.12em; text-transform: uppercase; font-weight: 600; }
    h1 { font-size: 74px; font-weight: 700; letter-spacing: -0.025em; margin: 18px 0 20px; }
    p { font-size: 32px; color: #9eb0a5; line-height: 1.45; }
  </style></head><body><div class="wrap">
    <div class="num mono">${esc(seg.kicker)}</div>
    <h1>${seg.title}</h1>
    <p>${seg.body ?? ''}</p>
  </div></body></html>`;
}

function splitShowcaseHtml(seg) {
  const previews = (seg.previews ?? [])
    .map((p) => {
      const b64 = readFileSync(resolve(p.image)).toString('base64');
      const status = p.status ? `<span class="ok">${esc(p.status)}</span>` : '';
      return `<div class="shot">
        <div class="shot-head mono"><span>${esc(p.label)}</span>${status}</div>
        <img src="data:image/png;base64,${b64}" />
      </div>`;
    })
    .join('');
  const toolCards = (seg.toolCards ?? [])
    .map(
      (card) => `<div class="tool-card">
        <h4 class="mono">${esc(card.title)}</h4>
        <p>${card.body}</p>
      </div>`,
    )
    .join('');
  return `<!doctype html><html><head><style>${BASE_CSS}
    body { padding: 48px 56px; align-items: stretch; justify-content: stretch; }
    .grid { display: grid; grid-template-columns: 0.94fr 1.06fr; gap: 36px; width: 100%; height: 100%; }
    .left { display: flex; flex-direction: column; gap: 22px; }
    .header { display: flex; align-items: center; justify-content: space-between; }
    .header h2 { font-size: 34px; font-weight: 700; letter-spacing: -0.02em; }
    .term {
      flex: 1; background: #0c100e; border: 1px solid rgba(124,212,156,0.28);
      border-radius: 16px; padding: 24px 26px; display: flex; flex-direction: column; gap: 16px;
      box-shadow: 0 20px 50px rgba(0,0,0,0.45);
    }
    .term-bar { display: flex; align-items: center; gap: 8px; padding-bottom: 12px; border-bottom: 1px solid rgba(255,255,255,0.08); }
    .dot { width: 11px; height: 11px; border-radius: 50%; }
    .term-title { margin-left: 8px; font-size: 15px; color: #8fa397; }
    pre { font-size: 15.5px; line-height: 1.5; color: #d6e2db; white-space: pre-wrap; overflow: hidden; }
    .cmd { color: #7cd49c; font-weight: 600; }
    .key { color: #9ec5fe; }
    .str { color: #f6c978; }
    .dim { color: #7c8f83; }
    .right { display: flex; flex-direction: column; gap: 20px; }
    .preview-row { display: grid; grid-template-columns: repeat(${Math.max(1, (seg.previews ?? []).length)}, 1fr); gap: 20px; }
    .shot {
      background: #0d1210; border: 1px solid rgba(255,255,255,0.16); border-radius: 16px;
      overflow: hidden; display: flex; flex-direction: column;
      box-shadow: 0 24px 60px rgba(0,0,0,0.5);
    }
    .shot-head {
      padding: 11px 16px; font-size: 14px; font-weight: 600; color: #b7c8be;
      border-bottom: 1px solid rgba(255,255,255,0.08); display: flex; justify-content: space-between;
    }
    .ok { color: #7cd49c; }
    .shot img { width: 100%; height: auto; display: block; }
    .tool-grid { display: grid; grid-template-columns: repeat(${Math.max(1, (seg.toolCards ?? []).length)}, 1fr); gap: 16px; margin-top: auto; }
    .tool-card {
      background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.12);
      border-radius: 14px; padding: 18px 20px;
    }
    .tool-card h4 { font-size: 17px; color: #8be0aa; margin-bottom: 6px; font-weight: 600; }
    .tool-card p { font-size: 16px; color: #b7c6bd; line-height: 1.4; }
    .badge-bar {
      display: flex; gap: 12px; flex-wrap: wrap;
      background: rgba(63, 145, 96, 0.12); border: 1px solid rgba(93, 189, 130, 0.3);
      border-radius: 14px; padding: 15px 20px; font-size: 16px; color: #d4e4da;
    }
    .badge-bar strong { color: #8be0aa; }
  </style></head><body>
    <div class="grid">
      <div class="left">
        <div class="header"><div class="pill">${esc(seg.pill ?? 'Live MCP & CLI')}</div></div>
        <div class="term">
          <div class="term-bar">
            <span class="dot" style="background:#ef6b6b"></span>
            <span class="dot" style="background:#f2c14e"></span>
            <span class="dot" style="background:#5dbd82"></span>
            <span class="term-title mono">${esc(seg.terminalTitle ?? 'Penmoss CLI & MCP')}</span>
          </div>
          <pre class="mono">${seg.terminalLinesHtml ?? ''}</pre>
        </div>
      </div>
      <div class="right">
        <div class="header"><h2>${seg.rightTitleHtml ?? ''}</h2></div>
        ${previews ? `<div class="preview-row">${previews}</div>` : ''}
        ${toolCards ? `<div class="tool-grid">${toolCards}</div>` : ''}
        ${seg.footerHtml ? `<div class="badge-bar"><span>${seg.footerHtml}</span></div>` : ''}
      </div>
    </div>
  </body></html>`;
}

function androidBackdropHtml(seg) {
  const bullets = (seg.bullets ?? [])
    .map((b) => {
      const lead = b.lead ? `<strong>${esc(b.lead)}</strong> — ` : '';
      return `<li><span class="dot"></span><span>${lead}${b.text}</span></li>`;
    })
    .join('');
  return `<!doctype html><html><head><style>${BASE_CSS}
    body { justify-content: flex-start; padding: 0; position: relative; }
    .phone-frame {
      position: absolute; left: 158px; top: 45px; width: 456px; height: 990px;
      border-radius: 16px; background: #090b0a;
      border: 3px solid rgba(255,255,255,0.18);
      box-shadow: 0 36px 90px rgba(0,0,0,0.65);
    }
    .copy { position: absolute; left: 720px; top: 155px; width: 1060px; }
    h2 { font-size: 56px; font-weight: 700; letter-spacing: -0.025em; margin: 22px 0 28px; line-height: 1.12; }
    ul { list-style: none; display: flex; flex-direction: column; gap: 26px; }
    li { display: flex; align-items: flex-start; gap: 18px; font-size: 28px; color: #b7c6bd; line-height: 1.4; }
    .dot { width: 12px; height: 12px; border-radius: 50%; background: #5dbd82; margin-top: 13px; flex-shrink: 0; }
    strong { color: #eef2ef; font-weight: 600; }
  </style></head><body>
    <div class="phone-frame"></div>
    <div class="copy">
      <div class="pill">${esc(seg.pill ?? 'Penmoss for Android')}</div>
      <h2>${seg.title ?? 'Full Mobile Parity.'}</h2>
      <ul>${bullets}</ul>
    </div>
  </body></html>`;
}

function outroHtml(seg) {
  const cards = (seg.cards ?? [])
    .map(
      (c) => `<div class="box">
        <h3>${esc(c.title)}</h3>
        <p>${c.body}</p>
      </div>`,
    )
    .join('');
  const cols = Math.max(1, Math.min(3, (seg.cards ?? []).length));
  return `<!doctype html><html><head><style>${BASE_CSS}
    .wrap { text-align: center; max-width: 1520px; padding: 60px; }
    h1 { font-size: 74px; font-weight: 700; letter-spacing: -0.025em; margin: 24px 0 26px; }
    .grid { display: grid; grid-template-columns: repeat(${cols}, 1fr); gap: 24px; margin-top: 38px; text-align: left; }
    .box {
      background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.12);
      border-radius: 16px; padding: 28px 30px;
    }
    .box h3 { font-size: 24px; color: #8be0aa; margin-bottom: 10px; font-weight: 600; }
    .box p { font-size: 21px; color: #b7c6bd; line-height: 1.45; }
  </style></head><body><div class="wrap">
    <div class="pill">${esc(seg.pill ?? 'Shipped Across Every Surface')}</div>
    <h1>${seg.title}</h1>
    ${cards ? `<div class="grid">${cards}</div>` : ''}
  </div></body></html>`;
}

function overlayHtml(tag, sub) {
  return `<!doctype html><html><head><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1920px; height: 1080px; background: transparent; overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif;
    }
    .badge {
      position: absolute; bottom: 14px; right: 24px;
      display: inline-flex; align-items: center; gap: 12px;
      padding: 8px 18px; border-radius: 999px;
      background: rgba(14, 19, 16, 0.92);
      border: 1px solid rgba(124, 212, 156, 0.42);
      box-shadow: 0 8px 24px rgba(0,0,0,0.45);
    }
    .tag {
      font-family: "SF Mono", Menlo, monospace; font-size: 15px; font-weight: 700;
      color: #7cd49c; letter-spacing: 0.08em;
    }
    .sep { color: rgba(255,255,255,0.28); }
    .sub { font-size: 16px; color: #e2eae5; font-weight: 500; }
  </style></head><body>
    <div class="badge">
      <span class="tag">${esc(tag)}</span>
      ${sub ? `<span class="sep">|</span><span class="sub">${esc(sub)}</span>` : ''}
    </div>
  </body></html>`;
}

function ff(args) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: 'inherit' });
}

function makeCardVideo(pngPath, duration, outPath) {
  ff([
    '-loop',
    '1',
    '-i',
    pngPath,
    '-t',
    String(duration),
    '-vf',
    'fps=30,format=yuv420p',
    '-c:v',
    'libx264',
    '-crf',
    '18',
    '-preset',
    'medium',
    outPath,
  ]);
}

function trimArgs(seg) {
  const args = [];
  if (seg.trimStart !== undefined) args.push('-ss', String(seg.trimStart));
  if (seg.duration !== undefined) args.push('-t', String(seg.duration));
  return args;
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });

const renderedPngs = new Map();
try {
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const id = String(i).padStart(2, '0');
    if (seg.type === 'intro') {
      const p = join(cardsDir, `${id}-intro.png`);
      await page.setContent(introHtml(seg));
      await page.screenshot({ path: p, type: 'png' });
      renderedPngs.set(i, p);
    } else if (seg.type === 'chapter') {
      const p = join(cardsDir, `${id}-chapter.png`);
      await page.setContent(chapterHtml(seg));
      await page.screenshot({ path: p, type: 'png' });
      renderedPngs.set(i, p);
    } else if (seg.type === 'splitShowcase') {
      const p = join(cardsDir, `${id}-showcase.png`);
      await page.setContent(splitShowcaseHtml(seg));
      await page.screenshot({ path: p, type: 'png' });
      renderedPngs.set(i, p);
    } else if (seg.type === 'outro') {
      const p = join(cardsDir, `${id}-outro.png`);
      await page.setContent(outroHtml(seg));
      await page.screenshot({ path: p, type: 'png' });
      renderedPngs.set(i, p);
    } else if (seg.type === 'desktopClip' && seg.overlayTag) {
      const p = join(cardsDir, `${id}-overlay.png`);
      await page.setContent(overlayHtml(seg.overlayTag, seg.overlaySub));
      await page.screenshot({ path: p, type: 'png', omitBackground: true });
      renderedPngs.set(i, p);
    } else if (seg.type === 'androidClip') {
      const p = join(cardsDir, `${id}-android-backdrop.png`);
      await page.setContent(androidBackdropHtml(seg));
      await page.screenshot({ path: p, type: 'png' });
      renderedPngs.set(i, p);
    }
  }
} finally {
  await browser.close();
}

const segFiles = [];
for (let i = 0; i < segments.length; i += 1) {
  const seg = segments[i];
  const id = String(i).padStart(2, '0');
  const outPath = join(segsDir, `${id}-${seg.type}.mp4`);

  if (
    seg.type === 'intro' ||
    seg.type === 'chapter' ||
    seg.type === 'splitShowcase' ||
    seg.type === 'outro'
  ) {
    const defaultDur = seg.type === 'splitShowcase' ? 5.5 : seg.type === 'chapter' ? 2.0 : 3.0;
    makeCardVideo(renderedPngs.get(i), seg.duration ?? defaultDur, outPath);
  } else if (seg.type === 'desktopClip') {
    const input = resolve(seg.input);
    const overlayPng = renderedPngs.get(i);
    const scalePad =
      'fps=30,scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#111513';
    if (overlayPng) {
      ff([
        ...trimArgs(seg),
        '-i',
        input,
        '-i',
        overlayPng,
        '-filter_complex',
        `[0:v]${scalePad}[base];[base][1:v]overlay=0:0,format=yuv420p[v]`,
        '-map',
        '[v]',
        '-c:v',
        'libx264',
        '-crf',
        '18',
        '-preset',
        'medium',
        outPath,
      ]);
    } else {
      ff([
        ...trimArgs(seg),
        '-i',
        input,
        '-vf',
        `${scalePad},format=yuv420p`,
        '-c:v',
        'libx264',
        '-crf',
        '18',
        '-preset',
        'medium',
        outPath,
      ]);
    }
  } else if (seg.type === 'androidClip') {
    const input = resolve(seg.input);
    const cfrPath = join(segsDir, `${id}-android-cfr.mp4`);
    ff(['-i', input, '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '18', cfrPath]);
    ff([
      '-loop',
      '1',
      '-i',
      renderedPngs.get(i),
      ...trimArgs(seg),
      '-i',
      cfrPath,
      '-filter_complex',
      '[1:v]scale=436:970:flags=lanczos[phone];[0:v][phone]overlay=168:55:shortest=1,format=yuv420p[v]',
      '-map',
      '[v]',
      '-c:v',
      'libx264',
      '-crf',
      '18',
      '-preset',
      'medium',
      outPath,
    ]);
  } else {
    throw new Error(`Unknown segment type: ${seg.type}`);
  }
  segFiles.push(outPath);
}

const durations = segFiles.map((f) =>
  Number(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        f,
      ],
      { encoding: 'utf8' },
    ).trim(),
  ),
);
console.log(
  'Segments:',
  segFiles.map((f, i) => `${f.split('/').pop()}=${durations[i].toFixed(2)}s`).join(', '),
);

if (segFiles.length === 1) {
  ff([
    '-i',
    segFiles[0],
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '18',
    '-preset',
    'medium',
    '-movflags',
    '+faststart',
    output,
  ]);
} else {
  const inputs = segFiles.flatMap((f) => ['-i', f]);
  const filters = segFiles.map((_, i) => `[${i}:v]fps=30,settb=1/30000,format=yuv420p[s${i}]`);
  let offset = durations[0] - fadeDuration;
  const firstOut = segFiles.length === 2 ? 'vout' : 'v1';
  filters.push(
    `[s0][s1]xfade=transition=fade:duration=${fadeDuration}:offset=${offset.toFixed(3)}[${firstOut}]`,
  );
  for (let i = 2; i < segFiles.length; i += 1) {
    offset += durations[i - 1] - fadeDuration;
    const outLabel = i === segFiles.length - 1 ? 'vout' : `v${i}`;
    filters.push(
      `[v${i - 1}][s${i}]xfade=transition=fade:duration=${fadeDuration}:offset=${offset.toFixed(3)}[${outLabel}]`,
    );
  }
  ff([
    ...inputs,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[vout]',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '18',
    '-preset',
    'medium',
    '-movflags',
    '+faststart',
    output,
  ]);
}

const totalDur = execFileSync(
  'ffprobe',
  [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    output,
  ],
  { encoding: 'utf8' },
).trim();
console.log(`FINAL SIZZLE REEL: ${output} (${totalDur}s)`);
