from copy import deepcopy
from validator import validate, metrics, explain
from contracts import normalize, InputError
import pytest


def problem():
    return {'guests': [{'id':'A','requiresWarm':True,'requiresWheelchair':True}, {'id':'B'}, {'id':'C','prefersWarm':True}],
            'tables':[{'id':'T1','capacity':2,'heated':True,'accessible':True,'wheelchairSlots':1}, {'id':'T2','capacity':2}],
            'apart':[['A','B']], 'together':[['A','C']], 'locked':{'A':'T1'},
            'previousAssignments':{'A':'T1','B':'T1','DEPARTED':'T2'}}


def test_valid():
    p=problem(); a={'A':'T1','B':'T2','C':'T1'}
    assert validate(p,a)==[]
    m=metrics(p,a)
    assert (m['movedGuests'],m['existingGuests'],m['newGuests'],m['removedGuests'])==(1,2,1,1)
    assert 'Previous assignment preserved' in explain(p,a,'A')

@pytest.mark.parametrize('a,expected', [
    ({'A':'T1','B':'T2'},'coverage'),
    ({'A':'T1','B':'T1','C':'T1'},'capacity'),
    ({'A':'T2','B':'T1','C':'T2'},'required warm'),
    ({'A':'T2','B':'T1','C':'T2'},'inaccessible'),
    ({'A':'T2','B':'T1','C':'T2'},'locked'),
    ({'A':'T1','B':'T1','C':'T2'},'forbidden'),
    ({'A':'T1','B':'T2','C':'T2'},'companion'),
    ({'A':'T1','B':'T2','C':'T3'},'Unknown'),
])
def test_reject(a,expected):
    assert any(expected in e for e in validate(problem(),a))

def test_closed_table():
    p=problem();p['tables'][0]['active']=False
    assert any('inactive' in e for e in validate(p,{'A':'T1','B':'T2','C':'T1'}))

def test_wheelchair_slots():
    p=problem();p['guests'][2]['requiresWheelchair']=True
    assert any('wheelchair slots' in e for e in validate(p,{'A':'T1','B':'T2','C':'T1'}))

def test_duplicate_guest():
    p=problem();p['guests'].append(deepcopy(p['guests'][0]))
    with pytest.raises(InputError):normalize(p)

def test_wrong_boolean():
    p=problem();p['guests'][0]['requiresWarm']='false'
    with pytest.raises(InputError):normalize(p)
