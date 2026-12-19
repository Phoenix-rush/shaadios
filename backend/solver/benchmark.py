"""Synthetic seeded feasible-by-construction datasets; no claimed measured results.

Two modes:

* default / --event : the original benchmark (initial solve, CP-SAT minimum-moves
  re-solve, cold full re-solve). Output format unchanged.
* --compare         : three-way comparison on one shared initial snapshot and one
  shared disruption per seed:
      1. coldResolve    - CP-SAT full re-solve, no previous plan, no retention objective
      2. greedyRepair   - GreedyRepair-v1 (pure Python heuristic, defined below)
      3. cpSatMinMoves  - CP-SAT with previous-plan hints and the retention objective
  Every candidate is validated by validator.validate() and measured by
  validator.metrics() against the SAME previous plan.

GreedyRepair-v1 is ONE reasonable heuristic written for this benchmark. It does not
represent every possible heuristic, and a greedy failure means only that this
implementation found no valid repair, not that no valid repair exists.
"""
import argparse
import gzip
import hashlib
import json
import os
import platform
import random
import statistics
import subprocess
import sys
from collections import defaultdict
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter

from contracts import normalize
from optimizer import solve
from validator import metrics, validate

APPROACHES = ('coldResolve', 'greedyRepair', 'cpSatMinMoves')
GREEDY_VERSION = 'GreedyRepair-v1'


# --------------------------------------------------------------------------- data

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


def disrupt(p, seed):
    """The benchmark disruption: 8 late RSVPs (3 need heat) and one heater failure.

    Returns a new problem WITHOUT previousAssignments, plus the failed table id.
    Identical to the disruption used by the original scenario().
    """
    changed = deepcopy(p)
    changed['guests'] += [{'id':f'NEW{i}','requiresWarm':i<3} for i in range(8)]
    # Actual disruption: remove heat from one previously heated table.
    changed['tables'][seed%20]['heated']=False
    return changed, changed['tables'][seed%20]['id']


def scenario(seed):
    p=generate(seed); first=solve(p)
    row={'seed':seed,'initial':summary(first)}
    if not first['accepted']:return row
    changed, _ = disrupt(p, seed)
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


# ----------------------------------------------------------------- greedy baseline

def greedy_repair(problem, previous):
    """GreedyRepair-v1: keep everyone, evict only broken placements, re-place greedily.

    Steps
      1. Start from `previous` for guests that still exist on a table that still exists.
      2. Evict guests whose seat now violates an individual hard rule (closed or
         unheated table for a heat-requiring guest, no wheelchair access/slot, lock
         mismatch), guests over table capacity or wheelchair slots, one guest of any
         forbidden pair sharing a table, and the later guest of any split companion pair.
      3. Re-place unplaced guests, hardest first (heat/wheelchair needs, then companions),
         one companion group at a time, first-fit by table id with this preference:
         heat-wanting guests try heated tables first, everyone else tries unheated first.
           a. join an already placed companion's table if the whole group fits;
           b. otherwise place the whole group (relocating its placed members) anywhere;
           c. otherwise bump ONE movable guest (no heat/wheelchair need, no companion,
              not locked) from a candidate table to another table, then place the group.
         Nothing deeper than that one-hop bump is attempted.
      4. A group that cannot be placed is reported as a failure; the result is then
         NOT a complete plan and must not be treated as valid.

    Returns dict(status, assignments, unplacedGuestIds, evictedGuests, bumps, message).
    status is 'COMPLETE' (candidate still needs independent validation) or 'NO_VALID_REPAIR'.
    """
    guests, tables, pairs, locks, _ = normalize(problem)
    partners, enemies = defaultdict(set), defaultdict(set)
    for a, b in pairs['together']:
        partners[a].add(b); partners[b].add(a)
    for a, b in pairs['apart']:
        enemies[a].add(b); enemies[b].add(a)

    where = {}
    members = {t: set() for t in tables}

    def put(g, t):
        where[g] = t; members[t].add(g)

    def take(g):
        t = where.pop(g, None)
        if t is not None:
            members[t].discard(g)
        return t

    def individually_ok(g, t):
        gu, tb = guests[g], tables[t]
        return (tb['active']
                and (not gu['requiresWarm'] or tb['heated'])
                and (not gu['requiresWheelchair'] or (tb['accessible'] and tb['wheelchairSlots'] > 0))
                and (g not in locks or locks[g] == t))

    def wheelchairs(t):
        return sum(guests[h]['requiresWheelchair'] for h in members[t])

    def fits(g, t):
        if not individually_ok(g, t) or len(members[t]) >= tables[t]['capacity']:
            return False
        if guests[g]['requiresWheelchair'] and wheelchairs(t) >= tables[t]['wheelchairSlots']:
            return False
        return not (enemies[g] & members[t])

    def component(g):
        seen, stack = {g}, [g]
        while stack:
            for m in partners[stack.pop()]:
                if m not in seen:
                    seen.add(m); stack.append(m)
        return sorted(seen)

    def table_order(group):
        want_heat = any(guests[m]['requiresWarm'] or guests[m]['prefersWarm'] for m in group)
        return sorted(tables, key=lambda t: (tables[t]['heated'] != want_heat, t))

    def place_all_at(group, t):
        done = []
        for m in group:
            if not fits(m, t):
                for d in done:
                    take(d)
                return False
            put(m, t); done.append(m)
        return True

    # 1-2. start from the previous plan and evict broken placements
    for g, t in previous.items():
        if g in guests and t in tables:
            put(g, t)
    evicted = set()
    for g in sorted(where):
        if not individually_ok(g, where[g]):
            take(g); evicted.add(g)
    for t in tables:
        while len(members[t]) > tables[t]['capacity']:
            g = max(members[t]); take(g); evicted.add(g)
        while wheelchairs(t) > tables[t]['wheelchairSlots']:
            g = max(h for h in members[t] if guests[h]['requiresWheelchair']); take(g); evicted.add(g)
    for a, b in pairs['apart']:
        if where.get(a) is not None and where.get(a) == where.get(b):
            take(b); evicted.add(b)
    for a, b in pairs['together']:
        if a in where and b in where and where[a] != where[b]:
            take(b); evicted.add(b)

    # 3. re-place, hardest first
    def difficulty(g):
        gu = guests[g]
        return (-(gu['requiresWarm'] + gu['requiresWheelchair']), -len(partners[g]), g)

    failed, bumps = [], 0

    def try_bump(group):
        nonlocal bumps
        for t in table_order(group):
            for h in sorted(members[t]):
                gu = guests[h]
                if gu['requiresWarm'] or gu['requiresWheelchair'] or partners[h] or h in locks:
                    continue
                for t2 in sorted(tables):
                    if t2 == t:
                        continue
                    take(h)
                    if fits(h, t2):
                        put(h, t2)
                        if place_all_at(group, t):
                            bumps += 1
                            return True
                        take(h)
                    put(h, t)
        return False

    for g in sorted((x for x in guests if x not in where), key=difficulty):
        if g in where or g in failed:
            continue
        comp = component(g)
        loose = [m for m in comp if m not in where]
        anchored = {where[m] for m in comp if m in where}
        if len(anchored) == 1:                              # (a) join the placed companion(s)
            if place_all_at(loose, next(iter(anchored))):
                continue
        group = comp
        saved = {m: where[m] for m in comp if m in where}
        for m in saved:                                     # (b) relocate the whole group
            take(m)
        if any(place_all_at(group, t) for t in table_order(group)):
            continue
        if try_bump(group):                                 # (c) one-hop bump
            continue
        for m, t in saved.items():                          # restore and report failure
            put(m, t)
        failed.extend(m for m in comp if m not in where)

    if failed:
        return dict(status='NO_VALID_REPAIR', assignments=None, unplacedGuestIds=sorted(set(failed)),
                    evictedGuests=len(evicted), bumps=bumps,
                    message=f'{GREEDY_VERSION} could not place {len(set(failed))} guest(s) '
                            f'(first: {sorted(set(failed))[0]}) with a one-hop bump; this does not prove '
                            f'that no valid repair exists')
    return dict(status='COMPLETE', assignments=dict(where), unplacedGuestIds=[],
                evictedGuests=len(evicted), bumps=bumps, message='')


# ----------------------------------------------------------------------- comparison

def sha(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def forced_moves_lower_bound(problem):
    """Existing guests whose previous seat is individually invalid now. A true lower bound."""
    guests, tables, _, locks, previous = normalize(problem)
    forced = 0
    for g, t in previous.items():
        if g not in guests:
            continue
        if t not in tables:
            forced += 1; continue
        gu, tb = guests[g], tables[t]
        if (not tb['active'] or (gu['requiresWarm'] and not tb['heated'])
                or (gu['requiresWheelchair'] and not (tb['accessible'] and tb['wheelchairSlots'] > 0))
                or (g in locks and locks[g] != t)):
            forced += 1
    return forced


def evaluate(problem_with_previous, assignments):
    """Independent validation plus movement metrics against the shared previous plan."""
    if assignments is None:
        return dict(independentValid=False, violations=['no complete candidate produced'])
    errors = validate(problem_with_previous, assignments)
    out = dict(independentValid=not errors, violations=errors[:10], violationCount=len(errors))
    if not errors:
        m = metrics(problem_with_previous, assignments)
        out.update(movedGuests=m['movedGuests'], movementPct=m['movementPct'],
                   movedGuestIds=m['movedGuestIds'], existingGuests=m['existingGuests'],
                   newGuests=m['newGuests'], warmPreferencesSatisfied=m['warmPreferencesSatisfied'],
                   warmPreferencesTotal=m['warmPreferencesTotal'])
    return out


def compare_scenario(seed, time_limit, workers):
    p = generate(seed)
    first = solve(p, time_limit=time_limit, workers=workers)
    row = {'seed': seed, 'snapshot': {'initialStatus': first['status'],
                                       'initialSolveMs': first.get('solveTimeMs')}}
    if not first['accepted']:
        row['snapshot']['error'] = 'initial solve not accepted; scenario skipped'
        return row, None
    previous = first['assignments']
    changed, failed_table = disrupt(p, seed)
    with_prev = deepcopy(changed); with_prev['previousAssignments'] = previous   # shared reference
    cold_input = deepcopy(changed)                                                # no previous plan
    row['snapshot'].update(
        initialAssignmentsSha256=sha(previous), disruptedTable=failed_table,
        changedProblemSha256=sha(with_prev), existingGuests=len(previous),
        newGuests=len(changed['guests']) - len(previous),
        forcedMovesLowerBound=forced_moves_lower_bound(with_prev))

    plans, res = {}, {}
    t0 = perf_counter(); cold = solve(cold_input, time_limit=time_limit, workers=workers)
    wall = (perf_counter() - t0) * 1000
    plans['coldResolve'] = cold.get('assignments')
    res['coldResolve'] = dict(status=cold['status'], solverTimeMs=cold.get('solveTimeMs'),
                              wallTimeMs=round(wall, 2), **evaluate(with_prev, cold.get('assignments')))

    t0 = perf_counter(); g = greedy_repair(with_prev, previous)
    wall = (perf_counter() - t0) * 1000
    plans['greedyRepair'] = g['assignments']
    res['greedyRepair'] = dict(status=g['status'], solverTimeMs=None, wallTimeMs=round(wall, 2),
                               algorithm=GREEDY_VERSION, evictedGuests=g['evictedGuests'], bumps=g['bumps'],
                               unplacedGuestIds=g['unplacedGuestIds'], message=g['message'],
                               **evaluate(with_prev, g['assignments']))

    t0 = perf_counter(); stable = solve(with_prev, time_limit=time_limit, workers=workers)
    wall = (perf_counter() - t0) * 1000
    plans['cpSatMinMoves'] = stable.get('assignments')
    res['cpSatMinMoves'] = dict(status=stable['status'], solverTimeMs=stable.get('solveTimeMs'),
                                wallTimeMs=round(wall, 2), minimumMovesProven=stable.get('minimumMovesProven'),
                                objectiveValue=stable.get('objectiveValue'),
                                bestObjectiveBound=stable.get('bestObjectiveBound'),
                                **evaluate(with_prev, stable.get('assignments')))
    row['approaches'] = res
    return row, {'seed': seed, 'initial': previous, **plans}


def stats(values):
    if not values:
        return None
    return dict(n=len(values), median=statistics.median(values), mean=round(statistics.mean(values), 2),
                best=min(values), worst=max(values))


def summarize(rows):
    done = [r for r in rows if 'approaches' in r]
    out = {'scenarios': len(rows), 'scenariosCompared': len(done), 'approaches': {}}
    for name in APPROACHES:
        cells = [r['approaches'][name] for r in done]
        valid = [c for c in cells if c['independentValid']]
        out['approaches'][name] = dict(
            validSolutions=len(valid), invalidOrFailed=len(cells) - len(valid),
            validRate=round(len(valid) / len(cells), 4) if cells else None,
            failedSeeds=[r['seed'] for r in done if not r['approaches'][name]['independentValid']],
            movedGuestsOverValid=stats([c['movedGuests'] for c in valid]),
            movementPctOverValid=stats([c['movementPct'] for c in valid]),
            wallTimeMs=stats([c['wallTimeMs'] for c in cells]),
            solverTimeMs=stats([c['solverTimeMs'] for c in cells if c['solverTimeMs'] is not None]))
    forced = [r['snapshot']['forcedMovesLowerBound'] for r in done]
    out['forcedMovesLowerBound'] = stats(forced)
    paired = [r for r in done if r['approaches']['greedyRepair']['independentValid']
              and r['approaches']['cpSatMinMoves']['independentValid']]
    cmp_ = dict(seedsWhereBothValid=[r['seed'] for r in paired], greedyEqualToCpSat=0, greedyMoreMoves=0, greedyFewerMoves=0)
    for r in paired:
        d = r['approaches']['greedyRepair']['movedGuests'] - r['approaches']['cpSatMinMoves']['movedGuests']
        cmp_['greedyEqualToCpSat' if d == 0 else 'greedyMoreMoves' if d > 0 else 'greedyFewerMoves'] += 1
    cmp_['cpSatMovesWhereGreedyFailed'] = {
        r['seed']: r['approaches']['cpSatMinMoves'].get('movedGuests') for r in done
        if not r['approaches']['greedyRepair']['independentValid']}
    out['greedyVsCpSat'] = cmp_
    return out


def markdown(summ, meta):
    a = summ['approaches']
    lines = ['# Benchmark comparison: cold re-solve vs greedy repair vs CP-SAT minimum-moves', '',
             f"Scenarios: {summ['scenariosCompared']}/{summ['scenarios']} compared. Seeds: {meta['seeds']}. "
             f"Workers: {meta['workers']}. Solver time budget: {meta['solverTimeLimitSeconds']} s per solve.", '',
             'Moves are counted over independently VALID candidates only; invalid or failed candidates are '
             'listed under "failed seeds" and are not averaged in.', '',
             '| Approach | Valid / total | Median moved | Mean moved | Best | Worst | Median wall ms | Max wall ms | Failed seeds |',
             '|---|---|---|---|---|---|---|---|---|']
    for name in APPROACHES:
        c, m, w = a[name], a[name]['movedGuestsOverValid'], a[name]['wallTimeMs']
        lines.append(f"| {name} | {c['validSolutions']}/{summ['scenariosCompared']} | "
                     f"{m['median'] if m else '-'} | {m['mean'] if m else '-'} | {m['best'] if m else '-'} | "
                     f"{m['worst'] if m else '-'} | {w['median'] if w else '-'} | {w['worst'] if w else '-'} | "
                     f"{c['failedSeeds'] or 'none'} |")
    f = summ['forcedMovesLowerBound']
    g = summ['greedyVsCpSat']
    lines += ['', f"Forced-move lower bound per scenario (guests whose previous seat became individually invalid): "
                  f"median {f['median']}, worst {f['worst']}.", '',
              f"Greedy vs CP-SAT where both valid (seeds {g['seedsWhereBothValid']}): equal moves in "
              f"{g['greedyEqualToCpSat']}, greedy more in {g['greedyMoreMoves']}, greedy fewer in {g['greedyFewerMoves']}.",
              f"Seeds where greedy found no valid repair, with CP-SAT's moves for them: {g['cpSatMovesWhereGreedyFailed'] or 'none'}.",
              '', '## Caveats', '',
              f"- {GREEDY_VERSION} is one heuristic written for this benchmark (one-hop bump only). It does not "
              'represent every possible heuristic; a failure means this implementation found no valid repair.',
              '- Ten synthetic, feasible-by-construction scenarios with loose capacity; not real wedding data.',
              '- Timings are from the machine in comparison-meta.json, not AWS Lambda, and exclude network latency.',
              '- Initial plans come from a multi-threaded CP-SAT solve; repeat runs on other machines can produce a '
              'different initial plan and therefore different move counts.']
    return '\n'.join(lines) + '\n'


# --------------------------------------------------------------------------- meta

def file_sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def cpu_model():
    try:
        for line in Path('/proc/cpuinfo').read_text().splitlines():
            if line.lower().startswith('model name'):
                return line.split(':', 1)[1].strip()
    except OSError:
        pass
    return platform.processor() or 'unknown'


def memory_gib():
    try:
        for line in Path('/proc/meminfo').read_text().splitlines():
            if line.startswith('MemTotal'):
                return round(int(line.split()[1]) / 1024 / 1024, 2)
    except (OSError, ValueError):
        pass
    return None


def git_info(override, note):
    here = Path(__file__).resolve().parent
    try:
        commit = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=here, capture_output=True, text=True,
                                check=True).stdout.strip()
        dirty = bool(subprocess.run(['git', 'status', '--porcelain'], cwd=here, capture_output=True, text=True,
                                    check=True).stdout.strip())
        return dict(commit=commit, workingTreeDirty=dirty, source='git rev-parse HEAD', note=note)
    except (OSError, subprocess.CalledProcessError):
        commit = override or os.environ.get('SHAADIOS_GIT_COMMIT') or 'unknown'
        return dict(commit=commit, workingTreeDirty=None,
                    source='--commit / SHAADIOS_GIT_COMMIT (no git repository found)' if commit != 'unknown' else 'unavailable',
                    note=note)


def build_meta(args, seeds):
    import ortools
    here = Path(__file__).resolve().parent
    return dict(
        generatedAtUtc=datetime.now(timezone.utc).isoformat(), command=' '.join(sys.argv), seeds=list(seeds),
        workers=args.workers, solverTimeLimitSeconds=args.time_limit,
        solverRandomSeed='42 (fixed inside optimizer.py; not configurable from this benchmark)',
        greedyAlgorithm=GREEDY_VERSION,
        software=dict(python=platform.python_version(), ortools=ortools.__version__,
                      implementation=platform.python_implementation()),
        hardware=dict(platform=platform.platform(), cpuModel=cpu_model(), logicalCpus=os.cpu_count(),
                      memoryGiB=memory_gib(),
                      note='Benchmark host, not AWS Lambda. Timings exclude network and Lambda cold start.'),
        git=git_info(args.commit, args.commit_note),
        sourceSha256={n: file_sha(here / n) for n in ('benchmark.py', 'optimizer.py', 'validator.py', 'contracts.py')})


def run_compare(args):
    seeds = range(args.first_seed, args.first_seed + args.seeds)
    out = Path(args.out_dir); out.mkdir(parents=True, exist_ok=True)
    rows, plans = [], []
    with open(out / 'comparison-results.jsonl', 'w', encoding='utf-8') as raw:
        for s in seeds:
            row, plan = compare_scenario(s, args.time_limit, args.workers)
            rows.append(row)
            if plan:
                plans.append(plan)
            raw.write(json.dumps(row, sort_keys=True) + '\n'); raw.flush()
            print(f"seed {s}: " + ', '.join(
                f"{n}={'valid ' + str(c['movedGuests']) + ' moved' if c['independentValid'] else 'INVALID/FAILED'}"
                for n, c in row.get('approaches', {}).items()), flush=True)
    meta = build_meta(args, seeds)
    summ = summarize(rows)
    (out / 'comparison-meta.json').write_text(json.dumps(meta, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    (out / 'comparison-summary.json').write_text(json.dumps(summ, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    (out / 'comparison-summary.md').write_text(markdown(summ, meta), encoding='utf-8')
    if args.save_plans:
        with gzip.open(out / 'comparison-plans.jsonl.gz', 'wt', encoding='utf-8') as f:
            for pl in plans:
                f.write(json.dumps(pl, sort_keys=True) + '\n')
    return summ


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--seeds',type=int,default=1)
    parser.add_argument('--event',action='store_true')
    parser.add_argument('--compare',action='store_true',
                        help='three-way comparison: cold re-solve, greedy repair, CP-SAT minimum-moves')
    parser.add_argument('--first-seed',type=int,default=0)
    parser.add_argument('--workers',type=int,default=2)
    parser.add_argument('--time-limit',type=float,default=20.0)
    parser.add_argument('--out-dir',default='docs/benchmarks')
    parser.add_argument('--commit',default=None,help='git commit hash to record when no .git directory is available')
    parser.add_argument('--commit-note',default='')
    parser.add_argument('--save-plans',action='store_true',help='also write initial and candidate plans (gzip JSONL)')
    args=parser.parse_args()
    if args.event:
        print(json.dumps({'mode':'solve','problem':generate(42)}))
    elif args.compare:
        run_compare(args)
    else:
        for s in range(args.seeds):print(json.dumps(scenario(s)),flush=True)
