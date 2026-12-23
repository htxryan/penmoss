"""Drive the Penmoss debug app on the headless emulator over adb, recording the screen and a caption log."""
import json, os, re, subprocess, sys, threading, time
import xml.etree.ElementTree as ET

ADB = os.environ.get('ADB', os.path.expanduser('~/Library/Android/sdk/platform-tools/adb'))
SERIAL = os.environ.get('ANDROID_SERIAL', 'emulator-5584')
OUT = os.environ.get('REC_OUT', '/tmp/rec')
os.makedirs(OUT, exist_ok=True)


def sh(*args, timeout=60):
    return subprocess.run([ADB, '-s', SERIAL, *args], capture_output=True, text=True, timeout=timeout)


# --- screen -----------------------------------------------------------------------------------

def _parse(el, out):
    for n in el.iter('node'):
        b = [int(v) for v in re.findall(r'\d+', n.get('bounds', '[0,0][0,0]'))]
        out.append({'text': n.get('text', ''), 'desc': n.get('content-desc', ''), 'rid': n.get('resource-id', ''),
                    'cls': n.get('class', ''), 'checked': n.get('checked') == 'true', 'clickable': n.get('clickable') == 'true',
                    'b': b})


def nodes():
    """Every node on screen, pop-up windows (menus) first; the keyboard and system bars left out."""
    for _ in range(5):
        try:
            r = sh('exec-out', 'uiautomator', 'dump', '--windows', '/dev/tty', timeout=150)
        except subprocess.TimeoutExpired:
            sh('shell', 'pkill', '-f', 'uiautomator')
            continue
        xml = r.stdout
        i = xml.find('<?xml')
        j = xml.rfind('</displays>')
        if i >= 0 and j > i:
            root = ET.fromstring(xml[i:j + len('</displays>')])
            out = []
            for w in root.iter('window'):
                if w.get('type') in ('TYPE_INPUT_METHOD', 'TYPE_SYSTEM'):
                    continue
                _parse(w, out)
            if out:
                return out
        time.sleep(0.7)
    return []


def match(n, q, exact):
    for v in (n['text'], n['desc'], n['rid'].split('/')[-1]):
        if not v:
            continue
        if (v == q) if exact else (q.lower() in v.lower()):
            return True
    return False


def find(q, exact=True, all_=False):
    ns = [n for n in nodes() if match(n, q, exact) and n['b'][2] > n['b'][0]]
    return ns if all_ else (ns[0] if ns else None)


def wait(q, timeout=20, exact=True):
    end = time.time() + timeout
    while time.time() < end:
        n = find(q, exact)
        if n:
            return n
        time.sleep(0.6)
    raise AssertionError(f'not on screen: {q}')


def gone(q, timeout=10, exact=True):
    end = time.time() + timeout
    while time.time() < end:
        if not find(q, exact):
            return
        time.sleep(0.6)
    raise AssertionError(f'still on screen: {q}')


def center(n):
    x1, y1, x2, y2 = n['b']
    return (x1 + x2) // 2, (y1 + y2) // 2


def tap_xy(x, y):
    sh('shell', 'input', 'tap', str(x), str(y))
    time.sleep(0.8)


def tap(q, exact=True, timeout=20):
    n = wait(q, timeout, exact)
    tap_xy(*center(n))
    return n


def long_press(q, exact=True):
    n = wait(q, 20, exact)
    x, y = center(n)
    sh('shell', 'input', 'swipe', str(x), str(y), str(x), str(y), '1500')
    time.sleep(0.8)


def row_checkbox(q):
    """The checkbox on the same row as the text q."""
    n = wait(q)
    cy = center(n)[1]
    boxes = [m for m in nodes() if ('CheckBox' in m['cls'] or m['checked'] or 'checkbox' in m['rid'].lower()) and m['b'][1] <= cy <= m['b'][3]]
    if not boxes:
        # Compose checkboxes show as View with checkable state: take the leftmost clickable on the row.
        boxes = sorted([m for m in nodes() if m['clickable'] and m['b'][1] <= cy <= m['b'][3] and m['b'][2] - m['b'][0] < 200], key=lambda m: m['b'][0])
    if not boxes:
        raise AssertionError(f'no checkbox beside {q}')
    return boxes[0]


def type_text(s, chunk=6):
    def esc(t):
        return t.replace('\\', '\\\\').replace(' ', '%s').replace("'", "\\'").replace('"', '\\"').replace('(', '\\(').replace(')', '\\)').replace('&', '\\&').replace('<', '\\<').replace('>', '\\>').replace(';', '\\;').replace('|', '\\|').replace('*', '\\*').replace('[', '\\[').replace(']', '\\]').replace('$', '\\$').replace('?', '\\?').replace('#', '\\#').replace('!', '\\!')
    for i in range(0, len(s), chunk):
        sh('shell', 'input', 'text', esc(s[i:i + chunk]))
        time.sleep(0.25)
    time.sleep(0.6)


def key(code):
    sh('shell', 'input', 'keyevent', str(code))
    time.sleep(0.6)


def back():
    key(4)


def swipe_up(px=900):
    sh('shell', 'input', 'swipe', '540', '1800', '540', str(1800 - px), '350')
    time.sleep(0.8)


def shot(name):
    with open(f'{OUT}/{name}.png', 'wb') as f:
        f.write(subprocess.run([ADB, '-s', SERIAL, 'exec-out', 'screencap', '-p'], capture_output=True).stdout)


def launch(fresh=False):
    if fresh:
        sh('shell', 'am', 'force-stop', 'app.penmoss.debug')
    sh('shell', 'am', 'start', '-n', 'app.penmoss.debug/app.penmoss.ui.MainActivity')
    time.sleep(3)


# --- recording and captions --------------------------------------------------------------------

class Recorder:
    def __init__(self, name):
        self.name, self.stop_flag, self.segments, self.caps = name, False, [], []
        self.thread = threading.Thread(target=self.loop, daemon=True)

    def loop(self):
        n = 0
        while not self.stop_flag:
            path = f'/sdcard/{self.name}-{n}.mp4'
            t0 = time.time()
            self.segments.append((path, t0))
            subprocess.run([ADB, '-s', SERIAL, 'shell', 'screenrecord', '--bit-rate', '6000000', '--time-limit', '170', path])
            n += 1

    def start(self):
        self.t0 = time.time()
        self.thread.start()
        time.sleep(1.5)

    def caption(self, text, tone='step'):
        self.caps.append({'t': time.time() - self.t0, 'text': text, 'tone': tone})

    def stop(self):
        time.sleep(1.5)
        self.stop_flag = True
        sh('shell', 'pkill', '-INT', 'screenrecord')
        self.thread.join(timeout=20)
        time.sleep(1)
        files = []
        for i, (path, t0) in enumerate(self.segments):
            local = f'{OUT}/{self.name}-seg{i}.mp4'
            subprocess.run([ADB, '-s', SERIAL, 'pull', path, local], capture_output=True)
            if os.path.exists(local) and os.path.getsize(local) > 0:
                files.append({'file': local, 'offset': t0 - self.t0})
        json.dump({'segments': files, 'captions': self.caps, 'end': time.time() - self.t0}, open(f'{OUT}/{self.name}.json', 'w'), indent=1)


RESULTS = []


def stepper(rec, item):
    def step(sid, text, fn, hold=1.4):
        rec.caption(f'{sid.upper()} · {text}')
        time.sleep(0.9)
        try:
            fn()
            time.sleep(hold)
            rec.caption(f'✓ {sid.upper()} · {text}', 'ok')
            res = {'item': item, 'id': sid, 'platform': 'A', 'ok': True}
        except Exception as e:  # noqa: BLE001
            msg = str(e).split('\n')[0][:160]
            rec.caption(f'✗ {sid.upper()} · {msg}', 'fail')
            res = {'item': item, 'id': sid, 'platform': 'A', 'ok': False, 'note': msg}
            shot(f'fail-{item}-{sid}')
        with open(f'{OUT}/results.jsonl', 'a') as f:
            f.write(json.dumps(res) + '\n')
        print(json.dumps(res), flush=True)
        time.sleep(0.9)
    return step


SEED_TAR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'app-seed.tar')


def save_seed():
    """Keeps the app's data as it is now (fresh seed, on Home), so reset() can restore it without the setup test."""
    sh('shell', 'am', 'force-stop', 'app.penmoss.debug')
    with open(SEED_TAR, 'wb') as f:
        subprocess.run([ADB, '-s', SERIAL, 'exec-out', 'run-as', 'app.penmoss.debug', 'tar', '-cf', '-', '--exclude=./lib', '--exclude=./code_cache', '.'], stdout=f, timeout=300)
    launch()


def restore_seed():
    sh('shell', 'am', 'force-stop', 'app.penmoss.debug')
    sh('shell', 'run-as app.penmoss.debug sh -c "rm -rf files databases shared_prefs no_backup cache app_webview datastore"')
    with open(SEED_TAR, 'rb') as f:
        subprocess.run([ADB, '-s', SERIAL, 'shell', 'run-as app.penmoss.debug tar -xf -'], stdin=f, timeout=300)


def reset():
    """A fresh app with the seed notebook, past the usage question, on Home."""
    if os.path.exists(SEED_TAR) and os.path.getsize(SEED_TAR) > 10000:
        restore_seed()
        launch()
        end = time.time() + 300
        while time.time() < end:
            if find('Open Menu'):
                return
            if find('Penmoss (debug)'):
                launch()
            time.sleep(3)
        wait('Open Menu', 30)
        return
    for attempt in range(4):
        sh('shell', 'pkill', '-f', 'uiautomator')
        sh('shell', 'pm', 'clear', 'app.penmoss.debug')
        # Copy the seed in with run-as, so the setup test needn't connect UiAutomation (slow under load).
        sh('shell', "cat /data/local/tmp/seed.bundle | run-as app.penmoss.debug sh -c 'mkdir -p files && cat > files/rec-seed.bundle'")
        try:
            r = sh('shell', 'am', 'instrument', '-w', '-e', 'class', 'app.penmoss.RecSetupTest',
                   'app.penmoss.debug.test/androidx.test.runner.AndroidJUnitRunner', timeout=300)
            out = r.stdout
        except subprocess.TimeoutExpired:
            out = 'timed out'
        if 'OK (1 test)' in out:
            break
        time.sleep(20)
    else:
        raise RuntimeError('setup failed: ' + out[-400:])
    launch()
    end = time.time() + 180
    while time.time() < end:
        if find('Open Menu'):
            break
        d = find('Don’t Share')
        if d:
            tap_xy(*center(d))
        elif find('Penmoss (debug)'):  # still on the launcher: the start was dropped
            launch()
        time.sleep(1)
    wait('Open Menu', 10)
    time.sleep(2)


def back_to(q, tries=6):
    for _ in range(tries):
        if find(q):
            return
        if find('Penmoss (debug)'):  # backed out to the launcher: open the app again
            sh('shell', 'monkey', '-p', 'app.penmoss.debug', '-c', 'android.intent.category.LAUNCHER', '1')
            time.sleep(4)
            continue
        back()
        time.sleep(1)
    wait(q, 5)


def scroll_to(q, exact=True, tries=8, px=700):
    for _ in range(tries):
        n = find(q, exact)
        if n and n['b'][3] < 2250:
            time.sleep(0.8)  # let a fling settle, then read the place again
            m = find(q, exact)
            if m and m['b'] == n['b']:
                return m
            continue
        swipe_up(px)
        time.sleep(1.0)
    return wait(q, 3, exact)


def settings_page(name):
    back_to('Open Menu')
    tap('Open Menu'); tap('Settings'); time.sleep(1.2)
    n = scroll_to(name)
    tap_xy(*center(n)); time.sleep(1.5)


def plugin_on(title):
    """Settings → Plugins: turns the plugin titled `title` on (answering Turn On)."""
    settings_page('Plugins')
    n = scroll_to(title)
    cx, cy = center(n)
    rows = [m for m in nodes() if m['clickable'] and m['b'][0] <= cx <= m['b'][2] and m['b'][1] <= cy <= m['b'][3]]
    row = min(rows, key=lambda m: (m['b'][2] - m['b'][0]) * (m['b'][3] - m['b'][1])) if rows else None
    if row and row['checked']:
        return
    tap_xy(980, cy)
    time.sleep(1.2)
    t = find('Turn On')
    if t:
        tap_xy(*center(t)); time.sleep(1.5)


def tab(name, y=None):
    """A view tab in a base's tab row, scrolling the row left if it's off-screen."""
    for _ in range(4):
        n = find(name)
        if n and n['b'][2] <= 1075:
            tap_xy(*center(n)); return
        ref = find('Table') or n
        yy = y or (center(ref)[1] if ref else 483)
        sh('shell', 'input', 'swipe', '900', str(yy), '200', str(yy), '300'); time.sleep(0.8)
    tap(name)


def field_text(hint_rect_top=100, hint_rect_bottom=330):
    """The text of the editable field in the top bar (a search box)."""
    ns = [n for n in nodes() if 'EditText' in n['cls'] and hint_rect_top < n['b'][1] < hint_rect_bottom]
    return ns[0]['text'] if ns else None


def type_checked(s, tries=3):
    """Types s into the focused top-bar field, slowly, and checks it arrived whole (a loaded machine drops keys)."""
    for _ in range(tries):
        type_text(s, chunk=1)
        time.sleep(0.8)
        got = field_text()
        if got is None or got == s:
            return
        # select all and delete, then type again
        sh('shell', 'input', 'keycombination', '113', '29'); key(67)
        time.sleep(0.6)
    raise AssertionError(f'could not type {s!r}')
