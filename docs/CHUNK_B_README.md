# ShaadiOS — Chunk B integration patch

Overlay this directory onto the Chunk A repository root. Existing `engine.py`, `requirements.txt`, `template.yaml` and smoke event are intentionally not included. Review the changes before copying, especially the replacement Dockerfile and handler.py. Keep OR-Tools 9.14.6206.

## Local acceptance

From repository root, activate your existing Python 3.12 virtual environment and run:

```bash
python -m pip install pytest
python -m pytest -q backend/tests
python backend/solver/benchmark.py --seeds 1
python backend/solver/benchmark.py --event > events/solve-400.json
```

The benchmark prints JSON Lines: initial solve and two same-input disrupted solves, with and without the previous-plan objective/hints. Both are given the same solver time limit and worker count. This is a full-reoptimization baseline, not a greedy baseline. Run more seeds only once the single-seed test passes; three solves per seed can take up to about 60 seconds of solver time. Store results and report failures as well as successes. Synthetic data is feasible by construction before disruptions, not real wedding data.

## API contract

Direct Lambda invocation: `{"mode":"solve","problem":{...}}`. See `events/solve-small.json`.

- Guest: `id`, optional `requiresWarm`, `prefersWarm`, `requiresWheelchair` (booleans default false).
- Table: `id`, `capacity`, optional `heated`, `accessible`, `active` (default true), `wheelchairSlots` (default zero). A wheelchair guest uses one regular seat and one wheelchair slot. Table accessibility is planner-supplied, not physically certified.
- `together`, `apart`: arrays of guest ID pairs; `locked`: guest ID to current table ID.
- `previousAssignments`: guest ID to previous table ID; IDs from removed guests or closed/removed tables can remain in this snapshot.
- Product caps: 500 guests, 80 tables, capacity up to 50 per table, at most 2,000 entries per pair list. These are app-level safeguards, not AWS limits. Do not send unknown constraint types; unrecognized fields do not implement constraints.

Outputs: `status`, `accepted`, `assignments`, timings, independently computed metrics, objective value/bound (when available). `accepted=true` denotes a validated candidate, NOT an approved or persisted plan. An `OPTIMAL` re-solve proves minimum table changes under the current model; `FEASIBLE` is valid but not proven optimal. `INFEASIBLE` or `UNKNOWN` must not replace a previous confirmed plan. No persistence or concurrency handling is included in this chunk.

## Objective

Maximize `(number of warm preferences + 1) * retained_existing_guests + satisfied_warm_preferences`. Every extra retained guest is worth more than all possible comfort gains, so an optimum is lexicographic. No previous assignment means no movement objective. New/removed guests are excluded from the movement denominator. Prior assignments are hints, except explicit locks. Explanations report satisfied constraints and changes, not counterfactual causation. Same-table seating is modeled; individual chair positions are not.

## Deploy using existing Chunk A stack

Rebuild with a fresh immutable ECR tag, use existing ECR repo, and run the same SAM deploy command with the new `SolverImageUri`. Invoke both `events/smoke.json` and `events/solve-small.json` locally and in AWS; then invoke `events/solve-400.json`. Inspect both Lambda invocation metadata and returned domain status. Cloud logs contain counts and timing, not guest data.

## Verification status

Python syntax compilation and 13 standalone validator/contract tests passed in the authoring environment. OR-Tools was not installed and pip could not obtain it here; the optimization tests and benchmarks have not been executed here. Docker and AWS deployment are not independently verified for this patch. No benchmark results are claimed. Use the established Chunk A environment to verify. SDK dependency resolution is deferred until the persistence layer; do not deploy any SDK-dependent code with unresolved dependency conflicts.
