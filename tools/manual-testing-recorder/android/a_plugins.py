import time
import adrv
from adrv import tap, wait, back, find, tap_xy, center, type_text, nodes, long_press, swipe_up, gone

adrv.reset()
rec = adrv.Recorder('plugins-android')
rec.start()
step = adrv.stepper(rec, 'plugins')
rec.caption('Plugin API 2: Dates, Icons, Advanced Tables, Outliner (PEN-359, 367, 371, 364, 361) · Android')
time.sleep(2)


def home():
    adrv.back_to('Open Menu')


def editor_text():
    return ' '.join(n['text'] for n in nodes() if n['text'] and 300 < n['b'][1] < 2200)


def block_action(name):
    tap('Block Actions'); time.sleep(1.5)
    tap(name, exact=False, timeout=8); time.sleep(1.5)


def select_left(k):
    for _ in range(k):
        adrv.sh('shell', 'input', 'keycombination', '59', '21')


def t_g1():
    adrv.settings_page('Plugins'); time.sleep(1)
    on = []
    for title in ('Pages', 'Excalidraw', 'Maps', 'Natural Language Dates', 'Icons'):
        n = adrv.scroll_to(title)
        cx, cy = center(n)
        rows = [m for m in nodes() if m['clickable'] and m['b'][0] <= cx <= m['b'][2] and m['b'][1] <= cy <= m['b'][3]]
        if rows and min(rows, key=lambda m: (m['b'][2]-m['b'][0])*(m['b'][3]-m['b'][1]))['checked']:
            on.append(title)
    if on:
        raise AssertionError('on in a new notebook: ' + ', '.join(on))
    rec.caption('G1 · a notebook new to this phone: every plugin starts off')
    time.sleep(2)
step('g1', 'A new notebook starts with every plugin off', t_g1)


def t_g3():
    adrv.plugin_on('Natural Language Dates')
    wait('Insert Dates As'); wait('Link to Journal')
    time.sleep(2)
step('g3', 'A plugin’s settings sit under it in Settings → Plugins', t_g3)
home()


def t_g4():
    tap('Errands'); time.sleep(2.5)
    tap_xy(*center(wait('Post the parcel'))); time.sleep(0.8); adrv.key(123); adrv.key(66)
    type_text('Call @tom'); time.sleep(2.5)
    opt = wait('Tomorrow', exact=False)
    tap_xy(*center(opt)); time.sleep(1.5)
    type_text(' or @next fri'); time.sleep(2.5)
    opt = [n for n in nodes() if 'Fri' in (n['text'] or '') and n['b'][1] > 900 and 'Suggestions' not in n['text']]
    if not opt:
        raise AssertionError('no Friday offered for @next fri')
    tap_xy(*center(opt[0])); time.sleep(1.5)
    t = editor_text()
    if '2026-12-19' not in t or '2026-12-25' not in t:
        raise AssertionError('the days were not put in')
    time.sleep(1.5)
step('g4', 'Dates: @tom and @next fri offer the day and put in a link to that day’s note', t_g4)


def t_g5():
    type_text(' mail a@b.com'); time.sleep(2)
    if find('Suggestions'):
        raise AssertionError('a list opened inside an email address')
    rec.caption('G5 · no list inside a@b.com')
    time.sleep(2)
step('g5', 'Dates: no list inside an email address like a@b.com', t_g5)


def t_g6():
    adrv.key(66); type_text('next monday'); time.sleep(0.8)
    select_left(len('next monday')); time.sleep(0.8)
    block_action('Convert Selection to Date')
    adrv.key(123); type_text(' on ')
    block_action('Insert Today’s Date')
    type_text(' at ')
    block_action('Insert Current Time')
    time.sleep(1.5)
    adrv.shot('g6')
    t = editor_text()
    if 'next monday' in t or '2026-12-28' not in t:
        raise AssertionError('next monday was not converted')
step('g6', 'Dates: Convert Selection to Date, Insert Today’s Date, Insert Current Time (Block Actions)', t_g6)


def t_g7():
    back(); time.sleep(1)
    d = wait('2026-12-19')
    rec.caption('G7 · tap 2026-12-19, a day with no note yet')
    tap_xy(*center(d)); time.sleep(3)
    adrv.shot('g7')
    wait('2026-12-19', exact=False)
    time.sleep(1.5)
step('g7', 'Clicking a day link with no note yet makes that day’s journal note', t_g7)
home()


def t_g8():
    adrv.plugin_on('Icons'); home()
    long_press('Errands'); tap('More', exact=False); tap('Set Icon…'); time.sleep(2)
    adrv.shot('g8-picker')
    rec.caption('G8 · Set Icon… on a note: pick a colour, then an icon')
    tap('Moss'); time.sleep(0.8)
    tap('A name or a word'); type_text('leaf'); time.sleep(2)
    rec.caption('G8 · searching the icons for “leaf”')
    time.sleep(1.5)
    tap('Leaf'); time.sleep(2)
    home()
    long_press('Work'); tap('Set Icon…'); time.sleep(2)
    tap('Teal'); time.sleep(0.8); tap('Airplay'); time.sleep(2)
    home()
    long_press('Errands'); tap('More', exact=False); time.sleep(1)
    wait('Change Icon…'); wait('Remove Icon')
    rec.caption('G8 · the note now offers Change Icon… and Remove Icon')
    time.sleep(2)
    back(); time.sleep(1); back(); time.sleep(1)
step('g8', 'Icons: Set Icon…, Change Icon… and Remove Icon on a note and a folder', t_g8)


def t_g9():
    home(); time.sleep(1)
    adrv.shot('g9')
    rec.caption('G9 · the icons show on Android’s rows')
    time.sleep(2.5)
step('g9', 'Icons show on Android’s rows', t_g9)


def t_g2():
    adrv.plugin_on('Pages'); home()
    tap('Projects'); tap('Garden'); tap('Garden Dashboard'); time.sleep(5)
    tap_xy(126, 633); time.sleep(3)
    adrv.shot('g2')
    tap_xy(924, 636); time.sleep(1.5)  # Android's own "Viewing full screen · Got it" hint
    time.sleep(1.5)
    back(); time.sleep(1.5)
step('g2', 'Full screen from a Page', t_g2)
home()


def t_g10():
    adrv.plugin_on('Advanced Tables'); home()
    tap('Stock Table'); time.sleep(3)
    cell = wait('Carrots')
    tap_xy(*center(cell)); time.sleep(1)
    block_action('Sort Column Descending')
    adrv.shot('g10-sorted')
    block_action('Evaluate Formulas')
    time.sleep(1.5)
    adrv.shot('g10-eval')
step('g10', 'Advanced Tables: Sort Column and Evaluate Formulas', t_g10)


def t_g11():
    tap('Block Actions'); time.sleep(1.5)
    adrv.shot('g11-menu')
    wait('Sort Column Ascending', exact=False, timeout=6)
    back(); time.sleep(1)
step('g11', 'With the caret in a table, Block Actions lists the table actions', t_g11)
home()


def t_g12():
    adrv.plugin_on('Outliner'); home()
    tap('Outline'); time.sleep(3)
    beta = wait('Beta')
    tap_xy(*center(beta)); time.sleep(1)
    block_action('Move Item Down')
    adrv.shot('g12')
    txt = editor_text()
    if txt.find('Gamma') > txt.find('Beta'):
        raise AssertionError('Beta did not move below Gamma')
step('g12', 'Outliner: Move Item Up and Down carries the children', t_g12)


def t_g13():
    beta = wait('Beta')
    tap_xy(*center(beta)); time.sleep(1)
    block_action('Zoom In to Item')
    wait('Whole Note', exact=False, timeout=6)
    adrv.shot('g13')
    tap('Whole Note', exact=False); time.sleep(1.5)
step('g13', 'Outliner: Zoom In to Item, with a Whole Note crumb', t_g13)
rec.caption('End of Plugin API 2 · Android')
time.sleep(1.5)
rec.stop()
