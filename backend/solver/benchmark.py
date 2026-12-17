"""Synthetic seeded feasible-by-construction datasets; no claimed measured results."""
import argparse
import json
import random
from copy import deepcopy
from optimizer import solve
from validator import metrics, validate


def generate(seed):
    rng=random.Random(seed)
    tables=[{'id':f'T{i:02}', 'capacity':10, 'heated':i<20,
             'accessible':i%2==0,'wheelchairSlots':2 if i%2==0 else 0}
            for i in range(50)]
    guests=[]; together=[]; apart=[]; planted={}
    for i,t in enumerate(tables):
        ids=[]
        for j in range(8):
            g=f'G{i*8+j:03}';ids.append(g);planted[g]=t['id']
            guests.append({'id':g,'requiresWarm':t['heated'] and j==0,
                           'requiresWheelchair':t['accessible'] and j==1,
                           'prefersWarm':rng.random()<0.35})
        together.append(ids[:2])
        if i>0:apart.append([ids[3],f'G{(i-1)*8+3:03}'])
    p={'guests':guests,'tables':tables,'together':together,'apart':apart,'locked':{}}
    assert not validate(p,planted)
    return p


def scenario(seed):
    p=generate(seed); first=solve(p)
    row={'seed':seed,'initial':summary(first)}
    if not first['accepted']:return row
    changed=deepcopy(p)
    changed['guests'] += [{'id':f'NEW{i}','requiresWarm':i<3} for i in range(8)]
    # Actual disruption: remove heat from one previously heated table.
    changed['tables'][seed%20]['heated']=False
    changed['previousAssignments']=first['assignments']
    stable=solve(changed)
    cold=deepcopy(changed);cold.pop('previousAssignments')
    baseline=solve(cold)
    row.update(stable=summary(stable),baseline=summary(baseline))
    if baseline['accepted']:
        row['baseline']['metrics']=metrics(changed,baseline['assignments'])
    return row


def summary(r):
    return {k:v for k,v in r.items() if k not in ('assignments','violations')}


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--seeds',type=int,default=1)
    parser.add_argument('--event',action='store_true');args=parser.parse_args()
    if args.event:
        print(json.dumps({'mode':'solve','problem':generate(42)}))
    else:
        for s in range(args.seeds):print(json.dumps(scenario(s)),flush=True)
