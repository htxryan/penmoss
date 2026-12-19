import time
import adrv
from adrv import tap, wait, gone, back, find, tap_xy, center, type_text, launch, nodes, swipe_up

GARDEN = '01MA59K5SHPMB28B8Y4CAYA3J3'
LINK = f'https://app.penmoss.app/app/notes/{GARDEN}'


def home():
    for _ in range(6):
        if find('Open Menu'):
            return
        back()
    launch()


def open_path(*names):
    home()
    for name in names:
        tap(name); time.sleep(1.2)
    time.sleep(1.5)


def set_relay(value):
    home(); tap('Open Menu'); tap('Settings'); tap('Personal'); time.sleep(1.2)
    for _ in range(4):
        if find('Save'):
            break
        swipe_up()
    field = [m for m in nodes() if 'EditText' in m['cls']][-1]
    tap_xy(*center(field)); time.sleep(0.4)
    adrv.sh('shell', 'input', 'keycombination', '113', '29'); adrv.key(67)
    if value:
        type_text(value)
    adrv.key(4); time.sleep(0.4)
    tap('Save'); time.sleep(1.5)


def menu_has(actions_desc, exact=True):
    tap(actions_desc, exact=exact); time.sleep(1.5)
    shown = bool(find('Open in Browser'))
    if not shown:
        swipe_up(700); time.sleep(1)
        shown = bool(find('Open in Browser'))
    time.sleep(1)
    back(); time.sleep(0.8)
    return shown


def link_note(title, text):
    """A new top-level note whose body is text; the link sits on the body's first lines."""
    home()
    tap('New Note'); time.sleep(1.5)
    if find('Top level'):
        tap('Top level'); time.sleep(2)
    type_text(title); adrv.key(66); time.sleep(0.4)
    type_text(text + ' '); time.sleep(1.5)
    back(); time.sleep(1.5)


adrv.reset()
rec = adrv.Recorder('links-android')
rec.start()
step = adrv.stepper(rec, 'links')
rec.caption('Penmoss links open in the app, and Open in Browser (PEN-351, 353, 354) · Android')
time.sleep(2)


def t_l1():
    set_relay('https://app.penmoss.app')
    wait('https://app.penmoss.app')
step('l1', 'Settings → Notebooks → Personal: set the Relay URL', t_l1)


def t_l2():
    problems = []
    open_path('Projects', 'Garden', 'Garden Plan')
    if not menu_has('Note Actions'):
        problems.append('note')
    open_path('Reading', 'Books'); wait('Base Actions')
    if not menu_has('Base Actions'):
        problems.append('base')
    open_path('Projects', 'Garden', 'Garden Dashboard'); time.sleep(2)
    acts = [n for n in nodes() if n['desc'].endswith(' Actions')]
    if acts:
        tap_xy(*center(acts[0])); time.sleep(1.5)
        if not find('Open in Browser'):
            problems.append('page')
        time.sleep(1); back(); time.sleep(0.8)
    else:
        problems.append('page (no actions button)')
    set_relay('')
    open_path('Projects', 'Garden', 'Garden Plan')
    if menu_has('Note Actions'):
        problems.append('still shown after clearing')
    set_relay('https://app.penmoss.app')
    if problems:
        raise AssertionError('Open in Browser missing: ' + ', '.join(problems))
step('l2', 'Open in Browser in the ⋯ menu of a note, a base and a page; gone once cleared', t_l2)


def t_l3():
    link_note('Link Test', 'Go ' + LINK)
    adrv.shot('l3-typed')
    tap_xy(300, 600); time.sleep(3)
    wait('Garden', exact=False)
    if not any('Garden' in (n['text'] or n['desc']) for n in nodes()):
        raise AssertionError('Garden Plan did not open')
step('l3', 'Tap a relay /app/notes/<id> link in a note: the note opens in Penmoss', t_l3, hold=2.0)


def t_l4():
    link_note('Heading Link', f'Go {LINK}#Watering')
    tap_xy(300, 600); time.sleep(3)
    adrv.shot('l4-landed')
    wait('Garden', exact=False)
step('l4', 'A link with #heading lands on that heading', t_l4, hold=2.5)


def t_l5():
    link_note('Missing Link', 'Go https://app.penmoss.app/app/notes/01ZZZZZZZZZZZZZZZZZZZZZZZZ')
    tap_xy(300, 600); time.sleep(4)
    adrv.shot('l5-missing')
step('l5', 'A link to a note not on this phone: it pulls, then says so', t_l5, hold=2.5)
rec.caption('End of Penmoss links · Android')
time.sleep(1.5)
rec.stop()
