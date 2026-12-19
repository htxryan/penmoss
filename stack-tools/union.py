import sys,re
# Resolve every conflict hunk in a file by keeping ours then theirs.
for p in sys.argv[1:]:
    s=open(p).read()
    out=[];mode=None
    for line in s.splitlines(keepends=True):
        if line.startswith('<<<<<<< '): mode='ours'; continue
        if line.startswith('=======') and mode=='ours': mode='theirs'; continue
        if line.startswith('>>>>>>> ') and mode=='theirs': mode=None; continue
        out.append(line)
    open(p,'w').write(''.join(out))
