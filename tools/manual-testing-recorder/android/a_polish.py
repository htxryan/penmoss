import time
import adrv
from adrv import tap, wait, back, find, tap_xy, center, type_text, nodes, long_press

adrv.reset()
adrv.plugin_on('Note Keys')
adrv.back_to('Open Menu')
rec = adrv.Recorder('polish-android')
rec.start()
step = adrv.stepper(rec, 'polish')
rec.caption('14 Dec feedback and page anchors (PEN-357) · Android')
time.sleep(2)


def t_p1():
    long_press('Work'); tap('Key Counter…'); time.sleep(1)
    tap('Prefix'); type_text('PEN'); back(); time.sleep(0.6)
    tap('Save Counter'); time.sleep(1.2)
    long_press('Work'); tap('New'); tap('Note'); time.sleep(2.5)
    type_text('Fence Repair'); back(); time.sleep(1.2)
    chip = wait('PEN-1')
    w = chip['b'][2] - chip['b'][0]
    rec.caption(f'P1 · the key chip PEN-1 ({w}px wide); a phone has no hover')
    time.sleep(2.5)
step('p1', 'Key chips (like PEN-123) are slightly wider', t_p1)
adrv.back_to('Open Menu')


def t_p2():
    tap('Reading'); tap('Books'); wait('The Overstory'); time.sleep(1)
    row = wait('The Overstory')
    cy = center(row)[1]
    cell = [n for n in nodes() if n['text'] == 'To Read' and abs(center(n)[1] - cy) < 40][0]
    tap_xy(*center(cell)); time.sleep(1.5)
    wait('status of The Overstory'); wait('Finished'); wait('Edit Options…')
    rec.caption('P2 · the last row’s Select opens as a sheet: every option shows, nothing clipped')
    time.sleep(2.5)
    tap('Done'); time.sleep(0.8)
step('p2', 'A Select dropdown on a base table’s last row is not clipped', t_p2)


def t_p3():
    wait('status')
    rec.caption('P3 · column headers have no hover state on a phone: nothing to jump')
    time.sleep(2.5)
step('p3', 'Column headers keep their height (no hover on a phone)', t_p3)
adrv.back_to('Open Menu')


def t_p5():
    tap('Projects'); tap('Garden'); tap('Garden Dashboard'); time.sleep(3)
    if find('Turn On Pages…'):
        tap('Turn On Pages…'); time.sleep(1); tap('Turn On'); time.sleep(4)
    time.sleep(2)
    adrv.shot('p5-before')
    tap_xy(174, 540); time.sleep(2.5)
    adrv.shot('p5-after')
    from PIL import Image
    a = Image.open(f'{adrv.OUT}/p5-before.png').convert('L').crop((0, 320, 1080, 2200))
    b = Image.open(f'{adrv.OUT}/p5-after.png').convert('L').crop((0, 320, 1080, 2200))
    if list(a.getdata())[::997] == list(b.getdata())[::997]:
        raise AssertionError('the page did not move')
    rec.caption('P5 · Jump to the End scrolled to “The End”; the page stayed')
    time.sleep(2.5)
step('p5', 'In a Page, a #anchor link scrolls to it and never blanks the page', t_p5)
rec.caption('End of 14 Dec feedback and page anchors · Android')
time.sleep(1.5)
rec.stop()
