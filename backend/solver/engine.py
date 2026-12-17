import json
from time import perf_counter

import ortools
from ortools.sat.python import cp_model


def smoke_solve() -> dict:
    """Minimal CP-SAT smoke test verifying native OR-Tools execution."""
    started = perf_counter()

    guests = ["G1", "G2", "G3", "G4"]
    tables = {
        "T1": {"capacity": 2, "heated": True},
        "T2": {"capacity": 2, "heated": False},
    }

    model = cp_model.CpModel()
    x = {
        (g, t): model.new_bool_var(f"x_{g}_{t}")
        for g in guests
        for t in tables
    }

    # Each guest assigned to exactly one table.
    for g in guests:
        model.add(sum(x[g, t] for t in tables) == 1)

    # Table capacity constraint.
    for t, table in tables.items():
        model.add(sum(x[g, t] for g in guests) <= table["capacity"])

    # G1 requires heated seating (T1).
    model.add(x["G1", "T1"] == 1)

    # G1 and G2 must sit at different tables.
    for t in tables:
        model.add(x["G1", t] + x["G2", t] <= 1)

    # G3 prefers heated seating (T1).
    model.maximize(x["G3", "T1"])

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 5.0
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 42

    status = solver.solve(model)

    result = {
        "solver": "OR-Tools CP-SAT",
        "ortoolsVersion": ortools.__version__,
        "status": solver.status_name(status),
        "solveTimeMs": round(solver.wall_time * 1000, 2),
        "assignments": {},
    }

    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        result["assignments"] = {
            g: t
            for g in guests
            for t in tables
            if solver.value(x[g, t]) == 1
        }
        result["objectiveValue"] = solver.objective_value

    result["totalTimeMs"] = round((perf_counter() - started) * 1000, 2)
    return result


if __name__ == "__main__":
    print(json.dumps(smoke_solve(), indent=2))
