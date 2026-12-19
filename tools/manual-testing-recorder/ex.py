import sys, time, adrv
def texts():
    return [(n['text'] or n['desc'], n['b']) for n in adrv.nodes() if (n['text'] or n['desc'])]
def snap(name):
    adrv.shot(name)
    import subprocess; subprocess.run(['sips','-Z','800',f"{adrv.OUT}/{name}.png"],capture_output=True)
