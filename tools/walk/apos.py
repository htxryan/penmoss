"""Temporary (never merged): the apostrophe walk on the hosted emulator. Prints what is on screen at each step."""
import sys, time, traceback
import adrv
from adrv import nodes, tap, back, shot


def said():
    return [n['text'] or n['desc'] for n in nodes() if n['text'] or n['desc']]


def step(name):
    def run(f):
        adrv.launch(); time.sleep(2)
        try:
            adrv.back_to('Open Menu')
            print('STEP', name, f() or '', flush=True)
        except Exception as e:  # noqa: BLE001
            print('STEP FAILED', name, repr(e)[:400], flush=True); traceback.print_exc()
        shot('end-' + name)
    return run


adrv.reset()
time.sleep(20)
shot('0-home'); print(said())


def searching(name, query):
    @step('search-' + name)
    def _():
        tap('Search'); time.sleep(1); adrv.type_text(query, chunk=1); time.sleep(4); shot('search-' + name)
        r = said(); return query, [t for t in r if t in ('Ryan’s List', "Ryan's Other Page", 'Elsewhere', 'Rain Gauge', 'No results') or t.startswith('No notes match')]


# Each with a control that has no apostrophe.
searching('ryans', "ryan's")
searching('ryans-li', "ryan's li")
searching('ryans-list', "ryan's list")
searching('ryans-ot', "ryan's ot")
searching('ryans-l', "ryan's l")
searching('control-rain-g', 'rain g')
searching('control-rain-ga', 'rain ga')


@step('link')
def _():
    tap('Elsewhere'); time.sleep(8); shot('link-0')
    adrv.tap_xy(330, 520); time.sleep(4); shot('link-1')
    adrv.key(123)  # End
    adrv.type_text(" [[ryan's l", chunk=1); time.sleep(3); shot('link-menu'); menu = said()
    rows = [n for n in nodes() if 'Ryan’s List' in (n['text'] + n['desc'])]
    if rows:
        adrv.tap_xy(*adrv.center(rows[0]))
    time.sleep(3); shot('link-made')
    return {'menu': menu, 'made': said()}


sys.exit(0)
