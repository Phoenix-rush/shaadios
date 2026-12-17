"""Preserve Chunk A/B direct invocation routes; add internal job stages."""
import json
import logging

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def lambda_handler(event, context):
    if not isinstance(event, dict):
        raise ValueError('Expected a JSON object')
    mode = event.get('mode')
    if mode in ('compute', 'publish'):
        from job_worker import run
        return run(mode, event)
    if mode == 'smoke':
        from engine import smoke_solve
        result = smoke_solve()
    elif mode == 'solve':
        from optimizer import solve
        result = solve(event.get('problem'), time_limit=20, workers=2)
    else:
        raise ValueError('Unsupported execution mode')
    logger.info(json.dumps({'event': 'solver_completed', 'requestId': context.aws_request_id,
                            'status': result['status'], 'solveTimeMs': result.get('solveTimeMs'),
                            'guestCount': len(result.get('assignments') or {})}))
    return result
