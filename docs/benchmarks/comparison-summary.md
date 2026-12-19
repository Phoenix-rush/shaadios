# Benchmark comparison: cold re-solve vs greedy repair vs CP-SAT minimum-moves

Scenarios: 10/10 compared. Seeds: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]. Workers: 2. Solver time budget: 20.0 s per solve.

Moves are counted over independently VALID candidates only; invalid or failed candidates are listed under "failed seeds" and are not averaged in.

| Approach | Valid / total | Median moved | Mean moved | Best | Worst | Median wall ms | Max wall ms | Failed seeds |
|---|---|---|---|---|---|---|---|---|
| coldResolve | 10/10 | 386.0 | 386 | 380 | 394 | 2501.625 | 2686.76 | none |
| greedyRepair | 6/10 | 3.0 | 2.5 | 0 | 3 | 2.33 | 61.37 | [0, 3, 6, 8] |
| cpSatMinMoves | 10/10 | 3.0 | 5.3 | 0 | 15 | 2316.775 | 2636.75 | none |

Forced-move lower bound per scenario (guests whose previous seat became individually invalid): median 0.0, worst 3.

Greedy vs CP-SAT where both valid (seeds [1, 2, 4, 5, 7, 9]): equal moves in 6, greedy more in 0, greedy fewer in 0.
Seeds where greedy found no valid repair, with CP-SAT's moves for them: {0: 7, 3: 15, 6: 11, 8: 5}.

## Caveats

- GreedyRepair-v1 is one heuristic written for this benchmark (one-hop bump only). It does not represent every possible heuristic; a failure means this implementation found no valid repair.
- Ten synthetic, feasible-by-construction scenarios with loose capacity; not real wedding data.
- Timings are from the machine in comparison-meta.json, not AWS Lambda, and exclude network latency.
- Initial plans come from a multi-threaded CP-SAT solve; repeat runs on other machines can produce a different initial plan and therefore different move counts.
