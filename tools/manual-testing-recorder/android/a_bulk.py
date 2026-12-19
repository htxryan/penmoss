import time
import adrv
from adrv import tap, wait, gone, back, find, tap_xy, center, type_text, long_press

adrv.reset()
tap('Reading'); tap('Books'); wait('Dune'); time.sleep(1)
rec = adrv.Recorder('bulk-android')
rec.start()
step = adrv.stepper(rec, 'bulk')
rec.caption('Bases: select several rows and act on them (PEN-352) · Android')
time.sleep(2)


def clear():
    if find('Clear Selection'):
        tap('Clear Selection')


def base():
    adrv.back_to('Board', 5)
    clear()
    tap('Table'); wait('Summarise', exact=False)


def t_b2():
    long_press('Dune'); wait('1 Selected')
    tap('Piranesi'); wait('2 Selected')
    tap('Middlemarch'); wait('3 Selected'); time.sleep(0.8)
    tap('Middlemarch'); wait('2 Selected')
step('b2', 'Long-press a row, then tap others to add or remove them', t_b2)
clear()



def keep_base():
    if not find('Summarise', exact=False):
        base()


def t_b3():
    problems = []
    tap('Board'); time.sleep(3); wait('New Note in To Read', exact=False)
    tap('Middlemarch Actions'); time.sleep(1.2); tap('Select'); wait('1 Selected')
    tap('The Overstory'); wait('2 Selected'); time.sleep(1.5)
    clear(); time.sleep(0.5)
    long_press('The Overstory'); time.sleep(1.5)
    if not find('1 Selected'):  # a slow machine can turn one long press into a tap: try once more
        base(); tap('Board'); time.sleep(3); long_press('The Overstory'); time.sleep(1.5)
    if not find('1 Selected'):
        problems.append('Board: a long press starts a drag (and sometimes opens the note) instead of selecting; select is in the card menu')
    base()
    tap('Cards'); time.sleep(3)
    long_press('Middlemarch'); time.sleep(1.5)
    if find('1 Selected'):
        tap('Dune'); wait('2 Selected'); time.sleep(1)
    else:
        problems.append('Cards: a long press on a card opened the note instead of selecting it')
    base()
    if problems:
        raise AssertionError('; '.join(problems))
step('b3', 'Board and Cards select the same way', t_b3)
keep_base()


def pick2():
    clear(); long_press('Dune'); wait('1 Selected'); tap('Piranesi'); wait('2 Selected')


def t_b4():
    pick2()
    tap('Set Property…'); wait('Set Property on 2 Notes')
    tap('aliases'); tap('status'); time.sleep(0.8)
    if find('Replace'):
        tap('Replace')
    if find('Reading'):
        tap('Reading')
    else:
        tap('Such as Fiction, Climate', exact=False); type_text('Reading')
    time.sleep(0.8)
    tap('Apply')
    time.sleep(1.2)
    adrv.shot('b4-undo')
    adrv.sh('shell', 'input', 'tap', '800', '2052')  # the snackbar's Undo: it lasts a few seconds, shorter than a screen read here
    time.sleep(2)
    wait('Finished')  # Piranesi is Finished again
    rec.caption('B4 · “Updated status on 2 notes. Undo”: Undo puts Piranesi back to Finished (b05 fixed)')
    time.sleep(2)
step('b4', 'Set Property… on both, then Undo', t_b4)
keep_base()


def t_b5():
    if not find('2 Selected'):
        pick2()
    tap('Bulk Actions'); tap('Add Tag…'); time.sleep(1.2); type_text('classic', chunk=1); time.sleep(1)
    tap('#classic'); time.sleep(0.6)
    tap('Add Tag'); time.sleep(2.5)
    tap('Bulk Actions'); tap('Remove Tag…'); time.sleep(1.2); tap('#classic'); time.sleep(0.8)
    tap('Remove Tag'); time.sleep(2.5)
step('b5', 'Add Tag… and Remove Tag… on the selection', t_b5)
keep_base()


def t_b7():
    clear(); long_press('Middlemarch'); tap('The Overstory'); wait('2 Selected')
    tap('Bulk Actions'); tap('Move to Trash'); wait('Move 2 Notes to Trash?', timeout=6)
    time.sleep(1)
    btns = [n for n in adrv.nodes() if n['text'] == 'Move to Trash']
    tap_xy(*center(btns[-1]))
    time.sleep(1.0)
    adrv.shot('b7-trashed')  # the rows are gone at once, the snackbar offers Undo (b07)
    adrv.sh('shell', 'input', 'tap', '800', '2052')  # the snackbar's Undo: it lasts 5 s, longer than two screen reads
    time.sleep(7); wait('Middlemarch'); wait('The Overstory')
step('b7', 'Move to Trash asks first, then Undo restores them', t_b7)
keep_base()


def t_b8():
    clear()
    tap('Board'); time.sleep(3); wait('New Note in To Read', exact=False)
    tap('Middlemarch Actions'); time.sleep(1.2); tap('Select'); wait('1 Selected')
    tap('The Overstory'); wait('2 Selected'); time.sleep(1)
    tap('Bulk Actions'); tap('Move to Lane…'); time.sleep(1.5)
    wait('Move 2 Notes to Lane')
    fin = [n for n in adrv.nodes() if n['text'] == 'Finished']
    tap_xy(*center(fin[-1])); time.sleep(3)
    clear(); time.sleep(1)
    base()
    rows = {n['text']: center(n)[1] for n in adrv.nodes() if n['text'] in ('Middlemarch', 'The Overstory', 'Finished')}
    fin = [n for n in adrv.nodes() if n['text'] == 'Finished']
    if len(fin) < 2:
        raise AssertionError(f'expected both notes in Finished, saw {len(fin)} Finished')
step('b8', 'Board: move several selected cards to a lane at once', t_b8, hold=2.0)
keep_base()


def t_b6():
    pick2()
    tap('Bulk Actions'); tap('Move to Folder…'); time.sleep(1.5); tap('Work'); time.sleep(1)
    if find('Move'):
        tap('Move')
    time.sleep(2); gone('Piranesi')
step('b6', 'Move to Folder… moves them all', t_b6)
rec.caption('End of Bases bulk actions · Android')
time.sleep(1.5)
rec.stop()
