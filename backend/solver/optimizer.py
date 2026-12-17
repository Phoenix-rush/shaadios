"""Sparse CP-SAT seating optimization, independent of AWS."""
from time import perf_counter
from ortools.sat.python import cp_model
from contracts import normalize, InputError
from validator import validate, metrics


def solve(problem, time_limit=20.0, workers=2):
    started = perf_counter()

    def result(status, **kwargs):
        return dict(status=status, assignments=None, accepted=False,
                    totalTimeMs=round((perf_counter()-started)*1000, 2), **kwargs)

    try:
        guests, tables, pairs, locks, previous = normalize(problem)
    except InputError as e:
        return result('INVALID_INPUT', message=str(e))

    # Safe prechecks (necessary conditions only, not a general conflict diagnosis).
    active = {t: v for t, v in tables.items() if v['active']}
    checks = [
        (len(guests), sum(t['capacity'] for t in active.values()), 'total seats'),
        (sum(g['requiresWarm'] for g in guests.values()),
         sum(t['capacity'] for t in active.values() if t['heated']), 'heated seats'),
        (sum(g['requiresWheelchair'] for g in guests.values()),
         sum(t['wheelchairSlots'] for t in active.values()), 'wheelchair slots'),
        (sum(g['requiresWheelchair'] and g['requiresWarm'] for g in guests.values()),
         sum(t['wheelchairSlots'] for t in active.values() if t['heated']), 'heated wheelchair slots'),
    ]
    for demand, supply, name in checks:
        if demand > supply:
            return result('INFEASIBLE', message=f'{name}: requires {demand}, available {supply}')

    model = cp_model.CpModel()
    eligible, x = {}, {}
    by_table = {t: [] for t in active}
    for g, guest in guests.items():
        eligible[g] = {t for t, table in active.items()
                       if (not guest['requiresWarm'] or table['heated'])
                       and (not guest['requiresWheelchair'] or
                            (table['accessible'] and table['wheelchairSlots'] > 0))
                       and (g not in locks or locks[g] == t)}
        if not eligible[g]:
            return result('INFEASIBLE', message=f'Guest {g} has no eligible table')
        for t in sorted(eligible[g]):
            x[g, t] = model.new_bool_var(f'x_{g}_{t}')
            by_table[t].append(g)
        model.add_exactly_one(x[g, t] for t in sorted(eligible[g]))

    for t, table in active.items():
        model.add(sum(x[g, t] for g in by_table[t]) <= table['capacity'])
        model.add(sum(x[g, t] for g in by_table[t] if guests[g]['requiresWheelchair'])
                  <= table['wheelchairSlots'])

    for a, b in pairs['apart']:
        for t in sorted(eligible[a] & eligible[b]):
            model.add(x[a, t] + x[b, t] <= 1)
    for a, b in pairs['together']:
        for t in sorted(eligible[a] | eligible[b]):
            model.add(x.get((a, t), 0) == x.get((b, t), 0))

    existing = sorted(set(guests) & set(previous))
    preferred = [g for g in guests if guests[g]['prefersWarm']]
    retained = sum(x.get((g, previous[g]), 0) for g in existing)
    warm = sum(x[g, t] for g in preferred for t in sorted(eligible[g]) if tables[t]['heated'])
    weight = len(preferred) + 1
    model.maximize(weight * retained + warm)

    # Old assignments are hints, not locks. Invalidated hints are omitted.
    for g in existing:
        old = previous[g]
        if (g, old) in x:
            for t in sorted(eligible[g]):
                model.add_hint(x[g, t], int(t == old))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(time_limit)
    solver.parameters.num_search_workers = int(workers)
    solver.parameters.random_seed = 42
    status = solver.solve(model)
    name = solver.status_name(status)
    timing = dict(solveTimeMs=round(solver.wall_time * 1000, 2), variableCount=len(x))
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return result(name, **timing, message={'INFEASIBLE': 'No assignment satisfies all hard constraints',
            'UNKNOWN': 'No conclusion within solver budget; previous plan unchanged',
            'MODEL_INVALID': 'Optimization model is invalid'}.get(name, 'Solver failed'))

    assignments = {g: t for (g, t), var in x.items() if solver.value(var)}
    errors = validate(problem, assignments)
    if errors:
        return result('VALIDATION_FAILED', **timing, violations=errors)
    return dict(status=name, accepted=True, assignments=assignments, **timing,
                totalTimeMs=round((perf_counter()-started)*1000, 2), violations=[],
                metrics=metrics(problem, assignments), objectiveValue=solver.objective_value,
                bestObjectiveBound=solver.best_objective_bound,
                minimumMovesProven=bool(existing) and status == cp_model.OPTIMAL)
