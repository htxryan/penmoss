"""Temporary (never merged): due dates on the hosted emulator."""
import datetime, sys, time, traceback
import adrv
from adrv import find, nodes, tap, back, shot, swipe_up, wait, center, tap_xy

def check(name):
    def run(f):
        adrv.launch(); time.sleep(2)
        try:
            print('PASS', name, f() or '', flush=True)
        except Exception as e:  # noqa: BLE001
            print('FAIL', name, repr(e)[:500], flush=True); traceback.print_exc()
        shot('end-' + name.replace(' ', '-'))
    return run

def said(): return [n['text'] or n['desc'] for n in nodes() if n['text'] or n['desc']]
def due(words): return next(n for n in nodes() if n['desc'].endswith(f'“{words}”') and (n['desc'].startswith('Due ') or n['desc'].startswith('Add Date')))
def press(n): tap_xy(*center(n)); time.sleep(1.2)
def day(n):
    d = datetime.date.today() + datetime.timedelta(days=n); return f'{d.day} {d:%b}'

adrv.reset(); time.sleep(15)

@check('by note')
def _():
    adrv.back_to('Open Menu'); tap('Tasks'); time.sleep(5); shot('a01-by-note'); return said()

@check('set from the row')
def _():
    press(due('Buy coffee')); shot('a02-sheet'); s = said(); tap('Tomorrow'); time.sleep(2); shot('a03-set'); r = said()
    assert '“Buy coffee” is due tomorrow.' in r, r
    return s, r

@check('undo')
def _():
    tap('Undo'); time.sleep(3); r = said(); assert 'Add Date to “Buy coffee”' in r, r

@check('pick a date')
def _():
    press(due('Post the parcel')); tap('Pick a Date…'); time.sleep(2); shot('a04-calendar'); s = said(); tap('Set'); time.sleep(3); shot('a05-today'); r = said()
    assert 'Due Today, “Post the parcel”' in r, r
    return s

@check('by due date')
def _():
    press(due('Buy coffee')); tap('Next Week'); time.sleep(8)
    tap('Sort By'); time.sleep(1); shot('a06-sort'); tap('By Due Date'); time.sleep(3); shot('a07-by-due'); r = said()
    assert 'Today' in r and 'No Due Date' in r, r
    return r

@check('remove')
def _():
    press(due('Post the parcel')); shot('a08-sheet-dated'); tap('Remove Date'); time.sleep(2); shot('a09-removed'); r = said()
    assert '“Post the parcel” has no due date.' in r, r

@check('kept after a restart')
def _():
    adrv.launch(fresh=True); time.sleep(6); adrv.back_to('Open Menu'); tap('Tasks'); time.sleep(5); r = said(); shot('a10-kept'); assert 'No Due Date' in r, r

@check('in the note')
def _():
    tap('Buy coffee'); time.sleep(6); shot('a11-note'); r = said(); n = next(x for x in nodes() if '📅' in x['text']); print(n)
    press(n); time.sleep(1); shot('a12-chip'); s = said(); return r, s

@check('back closes the menu')
def _():
    back(); time.sleep(1); shot('a13-back'); r = said(); assert 'Buy coffee' in ' '.join(r), r; return r

@check('due date from the plus')
def _():
    n = next(x for x in nodes() if 'Post the parcel' in x['text']); x1, y1, x2, y2 = n['b']; tap_xy(x1 + 200, (y1 + y2) // 2); time.sleep(3); shot('a14-typing')
    tap('Insert a Block'); time.sleep(2); shot('a15-insert'); s = said(); tap('Due Date…'); time.sleep(3); shot('a16-insert-menu'); return s, said()

@check('pick there')
def _():
    tap('Tomorrow', exact=False); time.sleep(2); shot('a17-picked'); return said()

@check('dark')
def _():
    adrv.sh('shell', 'cmd', 'uimode', 'night', 'yes'); time.sleep(4); adrv.launch(fresh=True); time.sleep(5); adrv.back_to('Open Menu'); tap('Tasks'); time.sleep(4); shot('a18-dark'); n = [x for x in nodes() if x['desc'].startswith(('Due ', 'Add Date'))]; press(n[0]); shot('a19-dark-sheet')

@check('large text')
def _():
    back(); adrv.sh('shell', 'settings', 'put', 'system', 'font_scale', '1.6'); time.sleep(4); adrv.back_to('Open Menu'); tap('Tasks'); time.sleep(4); shot('a20-large')

sys.exit(0)
