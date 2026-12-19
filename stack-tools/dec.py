import re
p='docs/decisions.md'
s=open(p).read()
def fix(m):
    rows={}
    for l in m.group(1).splitlines(True): rows[l.split('|')[1].strip()]=l
    for l in m.group(2).splitlines(True): rows[l.split('|')[1].strip()]=l
    return ''.join(rows[k] for k in sorted(rows, key=lambda k:int(k[1:])))
s=re.sub(r"<<<<<<< HEAD\n(.*?)=======\n(.*?)>>>>>>> [^\n]+\n", fix, s, flags=re.S)
assert '<<<<<<<' not in s
open(p,'w').write(s)
