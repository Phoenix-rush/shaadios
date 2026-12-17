"""Validated input contract. No AWS or OR-Tools dependency."""
class InputError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise InputError(message)


def identifier(value):
    return isinstance(value, str) and 0 < len(value.strip()) <= 128


def flag(row, key, default=False):
    value = row.get(key, default)
    require(type(value) is bool, f'{key} must be boolean')
    return value


def normalize(data):
    require(isinstance(data, dict), 'problem must be an object')
    guests, tables = {}, {}
    for key, target, limit in [('guests', guests, 500), ('tables', tables, 80)]:
        rows = data.get(key)
        require(isinstance(rows, list) and 0 < len(rows) <= limit,
                f'{key} must contain 1..{limit} records')
        for row in rows:
            require(isinstance(row, dict), f'{key} record must be an object')
            i = row.get('id')
            require(identifier(i) and i not in target, f'Invalid or duplicate {key} id')
            if key == 'guests':
                target[i] = {k: flag(row, k) for k in
                             ('requiresWarm', 'prefersWarm', 'requiresWheelchair')}
            else:
                cap = row.get('capacity')
                slots = row.get('wheelchairSlots', 0)
                require(type(cap) is int and 1 <= cap <= 50, 'Invalid capacity')
                require(type(slots) is int and 0 <= slots <= cap, 'Invalid wheelchairSlots')
                accessible = flag(row, 'accessible')
                require(accessible or slots == 0, 'Inaccessible table cannot have wheelchair slots')
                target[i] = dict(capacity=cap, wheelchairSlots=slots, accessible=accessible,
                                 heated=flag(row, 'heated'), active=flag(row, 'active', True))
    pairs = {}
    for key in ('together', 'apart'):
        rows = data.get(key, [])
        require(isinstance(rows, list) and len(rows) <= 2000, f'Invalid {key} list')
        unique = set()
        for pair in rows:
            require(isinstance(pair, list) and len(pair) == 2 and
                    all(identifier(i) and i in guests for i in pair) and pair[0] != pair[1],
                    f'Invalid {key} pair')
            unique.add(tuple(sorted(pair)))
        pairs[key] = sorted(unique)
    locks = data.get('locked', {})
    previous = data.get('previousAssignments', {})
    require(isinstance(locks, dict) and all(identifier(g) and g in guests and
            identifier(t) and t in tables for g, t in locks.items()), 'Invalid locked assignment')
    require(isinstance(previous, dict) and len(previous) <= 500 and all(
            identifier(g) and identifier(t) for g, t in previous.items()), 'Invalid previousAssignments')
    return guests, tables, pairs, locks, previous
