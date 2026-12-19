"""Compose one work item's video: a title card, then Browser, Mac and Android parts, 1920x1080.

python3 compose.py <dir> "<Title>" "<keys and PR>"
<dir> holds browser.webm, mac.mp4 (optional), <name>-android.json + segments (optional).
"""
import glob, json, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFont

D, TITLE, SUB = os.path.abspath(sys.argv[1]), sys.argv[2], sys.argv[3]
W, H = 1920, 1080
BG = (20, 24, 21)
INK = (236, 240, 232)
MUTE = (160, 172, 160)
ACC = (94, 186, 125)
F = '/System/Library/Fonts/SFNS.ttf'
COMMIT = os.environ.get('REC_COMMIT', 'd256753e')
TMP = os.path.join(D, 'parts')
os.makedirs(TMP, exist_ok=True)


def font(size, bold=False):
    f = ImageFont.truetype(F, size)
    try:
        f.set_variation_by_name('Bold' if bold else 'Regular')
    except Exception:
        pass
    return f


def wrap(draw, text, fnt, width):
    words, lines, cur = text.split(), [], ''
    for w in words:
        t = (cur + ' ' + w).strip()
        if draw.textlength(t, font=fnt) <= width:
            cur = t
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def card(path, big, small, tiny=''):
    im = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(im)
    fb, fs, ft = font(76, True), font(40), font(28)
    y = 380
    for line in wrap(d, big, fb, 1500):
        d.text((210, y), line, font=fb, fill=INK)
        y += 92
    d.text((210, y + 24), small, font=fs, fill=ACC)
    if tiny:
        d.text((210, y + 90), tiny, font=ft, fill=MUTE)
    im.save(path)


def still(png, secs, out):
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-loop', '1', '-i', png, '-t', str(secs), '-r', '30',
                    '-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', out], check=True)


def fit(src, out, extra=''):
    vf = f'scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=0x141815,fps=30,format=yuv420p{extra}'
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', src, '-an', '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', out], check=True)


def android(meta_path, out):
    meta = json.load(open(meta_path))
    segs = meta['segments']
    # Join the phone's segments, each placed at its offset.
    lst = os.path.join(TMP, 'a-list.txt')
    with open(lst, 'w') as f:
        for s in segs:
            f.write(f"file '{s['file']}'\n")
    joined = os.path.join(TMP, 'a-joined.mp4')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-an', '-vf', 'fps=30,format=yuv420p',
                    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', joined], check=True)
    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', joined],
                               capture_output=True, text=True).stdout.strip())
    caps = meta['captions']
    # One caption panel image per caption, on the right of the phone.
    imgs = []
    for i, c in enumerate(caps):
        im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        col = {'ok': (31, 111, 67, 255), 'fail': (179, 38, 30, 255)}.get(c['tone'], (40, 48, 42, 255))
        fb = font(40, True)
        lines = wrap(d, c['text'], fb, 760)
        h = 60 + 54 * len(lines)
        x0, y0 = 1060, H // 2 - h // 2
        d.rounded_rectangle([x0, y0, x0 + 820, y0 + h], 18, fill=col)
        y = y0 + 30
        for line in lines:
            d.text((x0 + 30, y), line, font=fb, fill=(255, 255, 255, 255))
            y += 54
        p = os.path.join(TMP, f'cap{i}.png')
        im.save(p)
        start = c['t']
        end = caps[i + 1]['t'] if i + 1 < len(caps) else dur + 1
        imgs.append((p, start, end))
    d0 = Image.new('RGB', (W, H), BG)
    ImageDraw.Draw(d0).text((140, 60), 'Android', font=font(44, True), fill=ACC)
    bgp = os.path.join(TMP, 'a-bg.png')
    d0.save(bgp)
    blank = os.path.join(TMP, 'blank.png')
    Image.new('RGBA', (W, H), (0, 0, 0, 0)).save(blank)
    cl = os.path.join(TMP, 'caps.txt')
    with open(cl, 'w') as f:
        first = imgs[0][1] if imgs else dur
        f.write(f"file '{blank}'\nduration {max(first, 0.04):.3f}\n")
        for p, st, en in imgs:
            f.write(f"file '{p}'\nduration {max(en - st, 0.04):.3f}\n")
        f.write(f"file '{imgs[-1][0] if imgs else blank}'\n")
    chain = ('[0:v]fps=30[bg];[1:v]scale=-2:1000[ph];[bg][ph]overlay=x=420:y=40[b1];'
             '[2:v]fps=30,format=rgba[cap];[b1][cap]overlay=0:0:eof_action=pass,format=yuv420p[v]')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-loop', '1', '-t', f'{dur:.2f}', '-i', bgp, '-i', joined,
                    '-f', 'concat', '-safe', '0', '-i', cl, '-filter_complex', chain, '-map', '[v]', '-t', f'{dur:.2f}',
                    '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', out], check=True)


parts = []
c0 = os.path.join(TMP, 'c0.png')
card(c0, TITLE, SUB, os.environ.get('REC_NOTE') or f'Recorded on the stack top with the email fix, {COMMIT}')
still(c0, 3, os.path.join(TMP, 'p0.mp4'))
parts.append(os.path.join(TMP, 'p0.mp4'))
for name, label in (('browser', 'Browser'), ('mac', 'Mac'), ('android', 'Android')):
    if name == 'android':
        metas = glob.glob(os.path.join(D, '*-android.json'))
        if not metas:
            continue
    else:
        srcs = glob.glob(os.path.join(D, f'{name}.webm')) + glob.glob(os.path.join(D, f'{name}.mp4'))
        if not srcs:
            continue
    cp = os.path.join(TMP, f'c-{name}.png')
    card(cp, label, TITLE)
    still(cp, 1.6, os.path.join(TMP, f'pc-{name}.mp4'))
    parts.append(os.path.join(TMP, f'pc-{name}.mp4'))
    out = os.path.join(TMP, f'p-{name}.mp4')
    if name == 'android':
        android(metas[0], out)
    else:
        fit(srcs[0], out)
    parts.append(out)
lst = os.path.join(TMP, 'list.txt')
with open(lst, 'w') as f:
    for p in parts:
        f.write(f"file '{p}'\n")
final = os.path.join(D, 'video.mp4')
subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-c:v', 'libx264', '-preset', 'medium',
                '-crf', '26', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', final], check=True)
print(final, os.path.getsize(final))
