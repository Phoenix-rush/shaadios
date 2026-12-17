"""Independent checks of a candidate, with no optimization dependency."""
from collections import Counter
from contracts import normalize


def validate(problem, assignments):
    guests, tables, pairs, locks, previous = normalize(problem)
    errors = []
    if not isinstance(assignments, dict):
        return ['Assignments must be an object']
    if set(assignments) != set(guests):
        errors.append('Guest coverage mismatch (missing or unexpected guest IDs)')
    counts, wheelchairs = Counter(), Counter()
    for g, t in assignments.items():
        if g not in guests or not isinstance(t, str) or t not in tables:
            errors.append(f'Unknown guest/table: {g}')
            continue
        guest, table = guests[g], tables[t]
        counts[t] += 1
        if not table['active']:
            errors.append(f'{g}: inactive table {t}')
        if guest['requiresWarm'] and not table['heated']:
            errors.append(f'{g}: required warm seating missing')
        if guest['requiresWheelchair']:
            wheelchairs[t] += 1
            if not table['accessible']:
                errors.append(f'{g}: inaccessible table {t}')
    for t, table in tables.items():
        if counts[t] > table['capacity']:
            errors.append(f'{t}: capacity exceeded')
        if wheelchairs[t] > table['wheelchairSlots']:
            errors.append(f'{t}: wheelchair slots exceeded')
    for a, b in pairs['together']:
        if a in assignments and b in assignments and assignments[a] != assignments[b]:
            errors.append(f'{a}/{b}: companion pair separated')
    for a, b in pairs['apart']:
        if a in assignments and b in assignments and assignments[a] == assignments[b]:
            errors.append(f'{a}/{b}: forbidden pair together')
    for g, t in locks.items():
        if assignments.get(g) != t:
            errors.append(f'{g}: locked assignment changed')
    return errors


def metrics(problem, assignments):
    guests, tables, _, _, previous = normalize(problem)
    existing = set(guests) & set(previous)
    moved = sorted(g for g in existing if assignments[g] != previous[g])
    preferred = [g for g in guests if guests[g]['prefersWarm']]
    warm = sum(tables[assignments[g]]['heated'] for g in preferred)
    return {'existingGuests': len(existing), 'newGuests': len(guests) - len(existing),
            'removedGuests': len(set(previous) - set(guests)), 'movedGuests': len(moved),
            'movedGuestIds': moved,
            'movementPct': round(100 * len(moved) / len(existing), 2) if existing else None,
            'warmPreferencesSatisfied': warm, 'warmPreferencesTotal': len(preferred)}


def explain(problem, assignments, guest_id):
    guests, tables, pairs, locks, previous = normalize(problem)
    g, t = guests[guest_id], assignments[guest_id]
    table = tables[t]
    facts = []
    if g['requiresWarm'] and table['heated']:
        facts.append('Required heated seating satisfied')
    elif g['prefersWarm']:
        facts.append('Warm preference satisfied' if table['heated'] else 'Warm preference not satisfied')
    if g['requiresWheelchair'] and table['accessible']:
        facts.append('Wheelchair-accessible table assigned')
    for key, relation in [('together', 'Together with'), ('apart', 'Separated from')]:
        for a, b in pairs[key]:
            if guest_id in (a, b):
                other = b if a == guest_id else a
                same = assignments.get(other) == t
                if same == (key == 'together'):
                    facts.append(f'{relation} {other}')
    if locks.get(guest_id) == t:
        facts.append('Locked assignment preserved')
    if guest_id in previous:
        facts.append('Previous assignment preserved' if previous[guest_id] == t else 'Previous assignment changed')
    return facts
