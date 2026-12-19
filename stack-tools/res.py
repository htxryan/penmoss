import sys,re
# res.py <mode> files... ; mode: tu (theirs then ours), ut (ours then theirs), t (theirs), u (ours)
mode=sys.argv[1]
for p in sys.argv[2:]:
    s=open(p).read()
    def f(m):
        o,t=m.group(1),m.group(2)
        return {'tu':t+o,'ut':o+t,'t':t,'u':o}[mode]
    s2=re.sub(r"<<<<<<< [^\n]*\n(.*?)=======\n(.*?)>>>>>>> [^\n]*\n",f,s,flags=re.S)
    open(p,'w').write(s2)
