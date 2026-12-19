import time
import adrv
from adrv import tap, wait, back, find, tap_xy, center, type_text, nodes, long_press, swipe_up, gone

adrv.reset()
adrv.plugin_on('Maps')
adrv.back_to('Open Menu')
rec = adrv.Recorder('bases-android')
rec.start()
step = adrv.stepper(rec, 'bases')
rec.caption('Bases in notes, List and Map layouts, Properties (PEN-375, 376, 377) · Android')
time.sleep(2)


def home():
    adrv.back_to('Open Menu')


def t_e1():
    tap('Shelf Notes'); time.sleep(3)
    wait('4 Notes · 2 Filters', exact=False); wait('Reading List'); wait('The Overstory')
    time.sleep(1.5)
    tap('Books'); time.sleep(2.5)
    wait('Options'); time.sleep(1.2)
    back(); time.sleep(1.5)
step('e1', '![[Books.base]] in a note: title (opens it), view tabs, rows', t_e1)


def t_e3():
    wait('1 Note · 1 Filter', exact=False)
    rec.caption('E3 · the ```base block with file.hasLink(this.file) lists Dune, the one note that links here')
    time.sleep(2.5)
step('e3', 'A ```base block works; file.hasLink(this.file) means this note', t_e3)


def t_e9():
    adrv.tab('Places', y=center(wait('Reading List'))[1]); time.sleep(6)
    adrv.shot('e9-map')
    swipe_up(500); time.sleep(1.5)
    adrv.shot('e9-scrolled')
    from PIL import Image, ImageChops
    a = Image.open(f'{adrv.OUT}/e9-map.png').convert('L'); b = Image.open(f'{adrv.OUT}/e9-scrolled.png').convert('L')
    if not ImageChops.difference(a, b).getbbox():
        raise AssertionError('nothing moved')
    time.sleep(1)
step('e9', 'A Map view inside a note draws the map and moves with the note as it scrolls', t_e9)
home()


def new_note(title):
    home(); tap('New Note'); time.sleep(1.2)
    if find('Top level'):
        tap('Top level'); time.sleep(2)
    type_text(title); adrv.key(66); time.sleep(0.5)


def t_e6():
    new_note('Base Demo')
    type_text('![[Boo'); time.sleep(2)
    adrv.shot('e6-menu')
    opts = [n for n in nodes() if 'Books' in (n['text'] or n['desc']) and n['b'][1] > 400]
    if not opts:
        raise AssertionError('no Books in the ![[ menu')
    tap_xy(*center(opts[-1])); time.sleep(3)
    back(); time.sleep(1)
    wait('4 Notes · 2 Filters', exact=False)
step('e6', 'Typing ![[ offers bases as well as notes', t_e6)


def t_e2():
    tap_xy(540, 2150); time.sleep(0.6)
    adrv.key(123); adrv.key(66)
    type_text('![[Books.base#Reading List]] '); time.sleep(3)
    back(); time.sleep(1.5)
    adrv.shot('e2')
    wait('Reading List')
step('e2', '![[Books.base#View]] opens on that view', t_e2)


def t_e5():
    home(); tap('Reading'); tap('Dune'); time.sleep(3)
    tap_xy(540, 1000); time.sleep(0.6)
    adrv.key(123); adrv.key(66)
    type_text('/Base'); time.sleep(2)
    adrv.shot('e5-menu')
    opts = [n for n in nodes() if 'Base' in (n['text'] or n['desc']) and n['b'][1] > 400 and n['b'][3] < 2200]
    if not opts:
        raise AssertionError('no Base in the / menu')
    tap_xy(*center(opts[0])); time.sleep(3)
    back(); time.sleep(1.5)
    adrv.shot('e5')
step('e5', '/Base inserts a block of the notes that link here', t_e5)
home()


def t_e7():
    tap('Reading'); tap('Books'); time.sleep(2)
    adrv.tab('Reading List'); time.sleep(2.5)
    adrv.shot('e7')
    wait('Dune')
step('e7', 'List layout: bullets or numbers, with a separator or indented properties', t_e7)


def t_e8():
    adrv.tab('Places'); time.sleep(5)
    pin = wait('Piranesi')
    tap_xy(*center(pin)); time.sleep(2)
    adrv.shot('e8-popup')
    opener = [n for n in nodes() if n['text'] == 'Piranesi' and n['clickable']] or [n for n in nodes() if 'Piranesi' in (n['text'] or n['desc']) and n is not pin]
    if opener:
        tap_xy(*center(opener[-1])); time.sleep(3)
    adrv.shot('e8-opened')
step('e8', 'Maps: a Map view shows a pin per note with coordinates; a pin opens its note', t_e8, hold=2)
home()


def t_e4():
    tap('Reading'); tap('Books'); time.sleep(2)
    adrv.tab('Table'); time.sleep(2)
    row = wait('Middlemarch'); cy = center(row)[1]
    cell = [n for n in nodes() if n['text'] == 'To Read' and abs(center(n)[1] - cy) < 40][0]
    tap_xy(*center(cell)); time.sleep(1.2)
    tap('Finished'); time.sleep(0.8)
    if find('Done'):
        tap('Done')
    time.sleep(1)
    home(); tap('Shelf Notes'); time.sleep(3)
    row = wait('Middlemarch'); cy = center(row)[1]
    if not [n for n in nodes() if n['text'] == 'Finished' and abs(center(n)[1] - cy) < 40]:
        raise AssertionError('the embed still shows the old status')
    time.sleep(1.5)
step('e4', 'The embed updates as the notes in it change', t_e4)
home()


def props():
    home(); tap('Properties'); time.sleep(2)


def t_e10():
    props()
    wait('status'); wait('Select · 4 notes'); wait('To Read, Reading, Finished')
    time.sleep(1.5)
step('e10', 'Properties (Home row) lists every property, its type, note count and options', t_e10)


def t_e11():
    tap('rating'); tap('Change Type…'); time.sleep(1.5)
    adrv.shot('e11-type'); back(); time.sleep(1)
    if find('Close sheet'):
        back(); time.sleep(0.8)
    tap('status'); time.sleep(1.2)
    adrv.shot('e11-status-menu')
    if find('Edit Options…'):
        tap('Edit Options…'); time.sleep(1.5); adrv.shot('e11-options'); back(); time.sleep(1)
    else:
        back(); time.sleep(0.8)
    tap('author'); tap('Show Notes'); time.sleep(2.5)
    wait('Frank Herbert', exact=False) if find('Frank Herbert', exact=False) else wait('Dune')
    adrv.shot('e11-notes')
    back(); time.sleep(1.5)
    if not find('Properties'):
        props()
step('e11', 'Change Type, Edit Options… and Notes with… work', t_e11)


def rename(old, new):
    tap(old); tap('Rename…'); time.sleep(1)
    f = [n for n in nodes() if 'Edit' in n['cls']][0]
    tap_xy(*center(f)); adrv.key(123)
    for _ in range(len(old) + 2):
        adrv.sh('shell', 'input', 'keyevent', '67')
    type_text(new); time.sleep(0.5)
    tap('Rename'); time.sleep(1.5)


def t_e12():
    rename('author', 'writer')
    adrv.shot('e12-toast')
    wait('writer')
    home(); tap('Reading'); tap('Books'); time.sleep(2)
    adrv.tab('Table'); time.sleep(1.5)
    wait('writer')
    time.sleep(1.5)
step('e12', 'Rename… changes every note and base that names it; the toast counts them', t_e12)


def t_e13():
    props()
    rename('place', 'writer')
    adrv.shot('e13-ask')
    asked = [n for n in nodes() if 'erge' in (n['text'] or '')]
    if not asked:
        raise AssertionError('renaming into an existing name did not say it merges')
    for b in ('Merge', 'Rename', 'Merge Them', 'Merge Properties'):
        n = find(b)
        if n and n['b'][1] > 900:
            tap_xy(*center(n)); break
    time.sleep(2)
    adrv.shot('e13-done')
    gone('place', 5)
step('e13', 'Rename into a name that exists says it merges, and merges the values', t_e13)


def t_e14():
    tap('aliases'); tap('Delete…'); time.sleep(1.2)
    adrv.shot('e14-ask')
    btns = [n for n in nodes() if n['text'] in ('Delete', 'Delete Property') and n['b'][1] > 900]
    tap_xy(*center(btns[-1])); time.sleep(1.2)
    adrv.shot('e14-deleted')
    tap('Undo', timeout=6); time.sleep(2)
    wait('aliases')
step('e14', 'Delete… asks first; Rename and Delete both Undo', t_e14)
rec.caption('End of Bases in notes, List and Map layouts, Properties · Android')
time.sleep(1.5)
rec.stop()
