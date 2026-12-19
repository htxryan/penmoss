import json, sys
f = sys.argv[1]; ids = sys.argv[2:]
for l in open(f):
    i = l.find('{"')
    if i < 0: continue
    d = json.loads(l[i:])
    if not ids or d['id'] in ids:
        print(d['id'], d['version'], json.dumps(d['data'], ensure_ascii=False)[:300])
