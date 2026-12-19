import benchmark
from validator import validate


def small_problem():
    tables = [
        {'id': 'H1', 'capacity': 3, 'heated': True, 'accessible': True, 'wheelchairSlots': 1},
        {'id': 'H2', 'capacity': 3, 'heated': True, 'accessible': False, 'wheelchairSlots': 0},
        {'id': 'C1', 'capacity': 4, 'heated': False, 'accessible': True, 'wheelchairSlots': 1},
    ]
    guests = [
        {'id': 'A', 'requiresWarm': True, 'requiresWheelchair': False, 'prefersWarm': False},
        {'id': 'B', 'requiresWarm': False, 'requiresWheelchair': False, 'prefersWarm': True},
        {'id': 'C', 'requiresWarm': False, 'requiresWheelchair': True, 'prefersWarm': False},
        {'id': 'D', 'requiresWarm': False, 'requiresWheelchair': False, 'prefersWarm': False},
    ]
    return {'guests': guests, 'tables': tables, 'together': [['A', 'B']], 'apart': [['A', 'D']], 'locked': {}}


def test_disruption_adds_eight_rsvps_and_removes_heat_without_mutating_input():
    p = benchmark.generate(0)
    snapshot = repr(p)
    changed, failed = benchmark.disrupt(p, 0)
    assert repr(p) == snapshot
    assert failed == 'T00' and changed['tables'][0]['heated'] is False and p['tables'][0]['heated'] is True
    new = [g for g in changed['guests'] if g['id'].startswith('NEW')]
    assert len(new) == 8 and sum(g['requiresWarm'] for g in new) == 3
    assert 'previousAssignments' not in changed


def test_greedy_repairs_heater_failure_and_result_passes_independent_validation():
    p = small_problem()
    previous = {'A': 'H1', 'B': 'H1', 'C': 'C1', 'D': 'C1'}
    assert validate({**p, 'previousAssignments': previous}, previous) == []
    p['tables'][1]['heated'] = True
    p['tables'][0]['heated'] = False            # heater fails at H1 where A and B sit
    p['previousAssignments'] = previous
    result = benchmark.greedy_repair(p, previous)
    assert result['status'] == 'COMPLETE' and result['unplacedGuestIds'] == []
    assert validate(p, result['assignments']) == []
    assert result['assignments']['A'] == result['assignments']['B']      # companions stay together
    assert result['assignments']['C'] == 'C1' and result['assignments']['D'] == 'C1'   # untouched guests keep seats


def test_greedy_reports_failure_instead_of_returning_an_invalid_plan():
    p = small_problem()
    for t in p['tables']:
        t['heated'] = False                      # nobody can satisfy A's heat requirement
    previous = {'A': 'H1', 'B': 'H1', 'C': 'C1', 'D': 'C1'}
    p['previousAssignments'] = previous
    result = benchmark.greedy_repair(p, previous)
    assert result['status'] == 'NO_VALID_REPAIR' and result['assignments'] is None
    assert 'A' in result['unplacedGuestIds']
    assert 'does not prove' in result['message']
    assert benchmark.evaluate(p, result['assignments'])['independentValid'] is False


def test_evaluate_rejects_candidates_that_break_hard_constraints():
    p = small_problem()
    previous = {'A': 'H1', 'B': 'H1', 'C': 'C1', 'D': 'C1'}
    p['previousAssignments'] = previous
    bad = {'A': 'C1', 'B': 'C1', 'C': 'C1', 'D': 'H1'}                  # A requires heat
    out = benchmark.evaluate(p, bad)
    assert out['independentValid'] is False and out['violationCount'] >= 1
    assert 'movedGuests' not in out                                      # no metrics for invalid plans
    assert benchmark.evaluate(p, None)['independentValid'] is False


def test_forced_moves_lower_bound_counts_only_individually_invalid_seats():
    p = small_problem()
    p['tables'][0]['heated'] = False
    p['previousAssignments'] = {'A': 'H1', 'B': 'H1', 'C': 'C1', 'D': 'C1'}
    assert benchmark.forced_moves_lower_bound(p) == 1                    # only A requires heat


def test_three_way_comparison_uses_one_snapshot_and_all_candidates_are_validated():
    row, plans = benchmark.compare_scenario(7, time_limit=10.0, workers=2)
    assert set(row['approaches']) == set(benchmark.APPROACHES)
    assert row['snapshot']['existingGuests'] == 400 and row['snapshot']['newGuests'] == 8
    assert row['snapshot']['initialAssignmentsSha256'] and row['snapshot']['changedProblemSha256']
    forced = row['snapshot']['forcedMovesLowerBound']
    for name, cell in row['approaches'].items():
        assert 'independentValid' in cell, name
        if cell['independentValid']:
            assert cell['movedGuests'] >= forced, name                   # nobody beats the lower bound
    cp, greedy, cold = (row['approaches'][n] for n in ('cpSatMinMoves', 'greedyRepair', 'coldResolve'))
    assert cp['independentValid'] and cp['minimumMovesProven'] is True
    assert cp['movedGuests'] <= cold['movedGuests']
    if greedy['independentValid']:
        assert cp['movedGuests'] <= greedy['movedGuests']
    # the stored plans are exactly what was validated
    with_prev, _ = benchmark.disrupt(benchmark.generate(7), 7)
    with_prev['previousAssignments'] = plans['initial']
    for name in benchmark.APPROACHES:
        if plans[name] is not None:
            assert validate(with_prev, plans[name]) == []


def test_summary_counts_greedy_failures_and_excludes_them_from_move_statistics():
    def cell(valid, moved=None):
        c = {'independentValid': valid, 'wallTimeMs': 1.0, 'solverTimeMs': None}
        if valid:
            c.update(movedGuests=moved, movementPct=moved / 4)
        return c
    rows = []
    for seed, greedy in enumerate([cell(True, 2), cell(False)]):
        rows.append({'seed': seed, 'snapshot': {'forcedMovesLowerBound': 1},
                     'approaches': {'coldResolve': cell(True, 380), 'greedyRepair': greedy,
                                    'cpSatMinMoves': cell(True, 2 + 8 * seed)}})
    s = benchmark.summarize(rows)
    g = s['approaches']['greedyRepair']
    assert g['validSolutions'] == 1 and g['validRate'] == 0.5 and g['failedSeeds'] == [1]
    assert g['movedGuestsOverValid']['n'] == 1 and g['movedGuestsOverValid']['worst'] == 2
    assert s['greedyVsCpSat']['greedyEqualToCpSat'] == 1
    assert s['greedyVsCpSat']['cpSatMovesWhereGreedyFailed'] == {1: 10}
