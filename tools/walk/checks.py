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

def tasks():
    adrv.back_to('Open Menu'); tap('Tasks'); time.sleep(4)

@check('undo')
def _():
    tasks(); press(due('Buy coffee')); tap('Tomorrow'); time.sleep(0.6); n = [x for x in nodes() if x['text'] == 'Undo'][0]; tap_xy(*center(n)); time.sleep(3); shot('b01-undone'); r = said(); assert 'Add Date to “Buy coffee”' in r, r

@check('undo a removed date, by due date')
def _():
    tap('Sort By'); tap('By Due Date'); time.sleep(2); press(due('Buy coffee')); tap('Today'); time.sleep(9)
    press(due('Buy coffee')); tap('Remove Date'); time.sleep(0.6); n = [x for x in nodes() if x['text'] == 'Undo'][0]; tap_xy(*center(n)); time.sleep(3); shot('b02-undone'); r = said(); assert 'Due Today, “Buy coffee”' in r, r

@check('chip while reading, and Back')
def _():
    n = next(x for x in nodes() if x['text'] == 'Buy coffee'); tap_xy(*center(n)); time.sleep(8); shot('b03-note')
    n = next(x for x in nodes() if x['text'].startswith('Buy coffee') and '📅' in x['text']); print(n); x1, y1, x2, y2 = n['b']; tap_xy(x1 + 420, y1 + 45); time.sleep(2); shot('b04-chip'); r = said(); assert 'Remove Date' in ' '.join(r), r
    back(); time.sleep(1.5); shot('b05-back'); r = said(); assert 'Remove Date' not in ' '.join(r) and 'Buy coffee' in ' '.join(r), r

@check('set from the chip, and the page says so')
def _():
    n = next(x for x in nodes() if x['text'].startswith('Buy coffee') and '📅' in x['text']); x1, y1, x2, y2 = n['b']; tap_xy(x1 + 420, y1 + 45); time.sleep(2); tap('Tomorrow', exact=False); time.sleep(2); shot('b06-set'); back(); time.sleep(4); shot('b07-tasks'); r = said(); assert 'Due Tomorrow, “Buy coffee”' in r, r

@check('at due with the plugin')
def _():
    adrv.plugin_on('Natural Language Dates'); tasks(); n = next(x for x in nodes() if x['text'] == 'Post the parcel'); tap_xy(*center(n)); time.sleep(7)
    n = next(x for x in nodes() if x['text'] == 'Post the parcel'); x1, y1, x2, y2 = n['b']; tap_xy(x1 + 330, (y1 + y2) // 2); time.sleep(3); adrv.key(123); adrv.type_text(' @due fri', chunk=1); time.sleep(2); shot('b08-at-due'); r = said(); print([t for t in r if 'Due' in t]); adrv.key(66); time.sleep(2); shot('b09-at-due-done')

@check('landscape')
def _():
    adrv.sh('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'); tasks(); adrv.sh('shell', 'settings', 'put', 'system', 'user_rotation', '1'); time.sleep(3); shot('b10-landscape'); press([x for x in nodes() if x['desc'].startswith(('Due ', 'Add Date'))][0]); shot('b11-landscape-sheet'); adrv.sh('shell', 'settings', 'put', 'system', 'user_rotation', '0')

sys.exit(0)
