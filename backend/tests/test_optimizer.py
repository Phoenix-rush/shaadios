from copy import deepcopy
import pytest
from optimizer import solve
from validator import validate


def base():
    return {'guests':[{'id':'A'},{'id':'B'},{'id':'C','prefersWarm':True}],
            'tables':[{'id':'T1','capacity':2,'heated':True},{'id':'T2','capacity':2}],
            'previousAssignments':{'A':'T1','B':'T1','C':'T2'}}


def run(p):
    return solve(p,time_limit=5,workers=1)


def test_stability_over_comfort():
    p=base();r=run(p)
    assert r['status']=='OPTIMAL' and r['minimumMovesProven']
    assert r['metrics']['movedGuests']==0 and r['metrics']['warmPreferencesSatisfied']==0


def test_initial_comfort():
    p=base();p.pop('previousAssignments');r=run(p)
    assert r['status']=='OPTIMAL' and r['assignments']['C']=='T1'


def test_new_guest_one_move():
    p=base();p['guests'].append({'id':'D','requiresWarm':True});r=run(p)
    assert r['status']=='OPTIMAL' and r['metrics']['movedGuests']==1
    assert r['assignments']['D']=='T1' and not validate(p,r['assignments'])


def test_new_guest_zero_moves():
    p=base();p['guests'].append({'id':'D'});r=run(p)
    assert r['status']=='OPTIMAL' and r['metrics']['movedGuests']==0


def test_removed_guest_not_counted():
    p=base();p['guests'].pop();r=run(p)
    assert r['metrics']['removedGuests']==1 and r['metrics']['movedGuests']==0


def test_closed_table_forced_move():
    p=base();p['tables'][0]['active']=False;p['tables'][1]['capacity']=3;r=run(p)
    assert r['status']=='OPTIMAL' and r['metrics']['movedGuests']==2


def test_deleted_old_table_forced_move():
    p=base();p['previousAssignments']['A']='DELETED';r=run(p)
    assert r['status']=='OPTIMAL' and r['metrics']['movedGuests']==1


def test_lock():
    p=base();p['locked']={'C':'T1'};r=run(p)
    assert r['status']=='OPTIMAL' and r['assignments']['C']=='T1'


def test_conflicting_pairs():
    p=base();p['apart']=[['A','B']];p['together']=[['A','B']];r=run(p)
    assert r['status']=='INFEASIBLE' and r['assignments'] is None


def test_companion_with_different_eligibility():
    p=base();p['guests'][0]['requiresWarm']=True;p['together']=[['A','B']];r=run(p)
    assert r['status']=='OPTIMAL' and r['assignments']['A']==r['assignments']['B']=='T1'


def test_accessibility():
    p=base();p['guests'][0]['requiresWheelchair']=True;p['tables'][1].update(accessible=True,wheelchairSlots=1);r=run(p)
    assert r['status']=='OPTIMAL' and r['assignments']['A']=='T2'


def test_slots_infeasible():
    p=base();p['guests'][0]['requiresWheelchair']=True;p['guests'][1]['requiresWheelchair']=True
    p['tables'][1].update(accessible=True,wheelchairSlots=1);r=run(p)
    assert r['status']=='INFEASIBLE' and not r['accepted']


def test_locked_closed_infeasible():
    p=base();p['locked']={'A':'T1'};p['tables'][0]['active']=False;p['tables'][1]['capacity']=3
    assert run(p)['status']=='INFEASIBLE'


def test_invalid_input():
    p=base();p['guests'].append(deepcopy(p['guests'][0]));assert run(p)['status']=='INVALID_INPUT'


def test_validation_gate(monkeypatch):
    monkeypatch.setattr('optimizer.validate',lambda *_:['forced failure'])
    r=run(base());assert r['status']=='VALIDATION_FAILED' and r['assignments'] is None


def test_against_exhaustive_search():
    from itertools import product
    from validator import metrics
    p=base();p['guests'].append({'id':'D','requiresWarm':True})
    ids=[g['id'] for g in p['guests']];tables=[t['id'] for t in p['tables']]
    scores=[]
    for choices in product(tables, repeat=len(ids)):
        a=dict(zip(ids,choices))
        if not validate(p,a):
            m=metrics(p,a);scores.append((m['movedGuests'],-m['warmPreferencesSatisfied']))
    r=run(p);m=r['metrics']
    assert (m['movedGuests'],-m['warmPreferencesSatisfied'])==min(scores)
