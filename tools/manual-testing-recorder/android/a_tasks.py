import time
import adrv
from adrv import tap, wait, gone, back, find, row_checkbox, tap_xy, center, type_text, launch, nodes

def home():
    for _ in range(5):
        if find('Open Menu'):
            return
        back()
    launch()

adrv.reset()
rec = adrv.Recorder('tasks-android')
rec.start()
step = adrv.stepper(rec, 'tasks')
rec.caption('Tasks across notes (PEN-214) · Android')
time.sleep(2)

step('t1', 'Open Tasks from Home', lambda: (tap('Tasks'), wait('Filter tasks')))
step('t2', 'Open tasks from several notes, each with its note and heading', lambda: [wait(q) for q in ('Ship relay links', 'Buy coffee', 'Sprint Plan', 'Errands', 'Launch')])
step('t3', 'The ☐ checkbox symbol is a task too', lambda: wait('★ Verify Android'))

def t4():
    tap('Completed'); wait('Update docs'); wait('Test the emulator'); time.sleep(1.2)
    tap('Open'); tap('Filter tasks'); type_text('coffee'); time.sleep(0.4); adrv.shot('t4-typing'); time.sleep(0.6); wait('Buy coffee'); gone('Ship relay links')
    rec.caption('T4 · typing in the filter: no error toast (b01 fixed)')
    time.sleep(1.2)
    adrv.sh('shell', 'input', 'keycombination', '113', '29'); adrv.key(67); adrv.key(4)
    wait('Ship relay links')
step('t4', 'Filter by status and by search text', t4)

def t5():
    tap_xy(*center(row_checkbox('Buy coffee'))); gone('Buy coffee')
    time.sleep(1)
    tap('Completed'); wait('Buy coffee'); time.sleep(1)
    tap('Buy coffee')  # opens the note
    time.sleep(3)
    # In the note the item shows ticked; untick it there.
    wait('Buy coffee', exact=False)
    tap_xy(*center(row_checkbox('Buy coffee')))
    time.sleep(1.5)
    adrv.back_to('Filter tasks')
    tap('Open'); wait('Buy coffee')
step('t5', 'Tick a task in the view, then untick it in its note', t5)

def t6():
    adrv.back_to('Filter tasks')
    tap('★ Verify Android'); time.sleep(3); wait('Verify Android', exact=False)
step('t6', 'Tap a task: its note opens at that task', t6, hold=2.2)

def t7():
    home(); tap('Open Menu'); tap('Settings'); tap('Home')
    n = wait('Tasks'); cy = center(n)[1]
    row = [m for m in nodes() if m['checked'] and m['b'][1] <= cy <= m['b'][3]] or [n]
    tap_xy(*center(row[0])); time.sleep(1)
    back(); back(); time.sleep(1)
    home()
    if find('Tasks'):
        raise AssertionError('Tasks shortcut still on Home')
    time.sleep(1.5)
    tap('Open Menu'); tap('Settings'); tap('Home')
    n = wait('Tasks'); tap_xy(*center(n)); time.sleep(1)
    back(); back(); home(); wait('Tasks')
step('t7', 'Hide the Tasks shortcut in Settings → Home, then bring it back', t7)

def t8():
    tap('Search'); time.sleep(1); type_text('task-todo:Verify'); time.sleep(2.5); wait('Sprint Plan')
step('t8', 'Search task-todo: also finds ☐ symbols', t8, hold=2.2)
rec.caption('End of Tasks · Android')
time.sleep(1.5)
rec.stop()
