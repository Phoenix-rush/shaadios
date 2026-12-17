"""Lambda adapter; preserves the Chunk A smoke route."""
import json
import logging
from engine import smoke_solve
from optimizer import solve

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def lambda_handler(event, context):
    if not isinstance(event, dict):
        raise ValueError('Expected a JSON object')
    mode = event.get('mode')
    if mode == 'smoke':
        result = smoke_solve()
    elif mode == 'solve':
        result = solve(event.get('problem'), time_limit=20, workers=2)
    else:
        raise ValueError('Unsupported execution mode')
    logger.info(json.dumps({'event': 'solver_completed', 'requestId': context.aws_request_id,
                            'status': result['status'], 'solveTimeMs': result.get('solveTimeMs'),
                            'guestCount': len(result.get('assignments') or {})}))
    return result
