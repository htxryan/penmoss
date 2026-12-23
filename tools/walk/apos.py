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


@step('1-search')
def _():
    tap('Search'); time.sleep(1); adrv.type_text("ryan's l", chunk=1); time.sleep(4); shot('1-search-ryan')
    return said()


@step('2-search-action')
def _():
    tap('Search'); time.sleep(1); adrv.type_text("today's", chunk=1); time.sleep(4); shot('2-search-today')
    return said()


@step('3-link')
def _():
    tap('Elsewhere'); time.sleep(8); shot('3-elsewhere')
    line = [n for n in nodes() if 'Start here' in n['text']][-1]
    x1, y1, x2, y2 = line['b']
    adrv.tap_xy(x1 + 330, (y1 + y2) // 2); time.sleep(3)
    adrv.key(123)  # End
    adrv.type_text(" [[ryan's l", chunk=1); time.sleep(3); shot('3-link-menu'); menu = said()
    adrv.key(66); time.sleep(3); shot('3-link-made')
    return {'menu': menu, 'made': said()}


@step('4-find')
def _():
    tap('Ryan’s List'); time.sleep(8); shot('4-note')
    out = {}
    for name, query in (('apostrophe', "it's"), ('quotes', '"so"')):
        tap('Note Actions'); time.sleep(1); n = adrv.scroll_to('Find in Note'); adrv.tap_xy(*adrv.center(n)); time.sleep(2)
        adrv.type_text(query, chunk=1); time.sleep(2); shot('4-find-' + name); out[name] = said()
        if name == 'apostrophe':
            back(); time.sleep(1); back(); time.sleep(2)
            if not adrv.find('Note Actions'):
                tap('Ryan’s List'); time.sleep(6)
    return out


sys.exit(0)
