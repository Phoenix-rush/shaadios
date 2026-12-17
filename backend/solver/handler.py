import json
import logging

from engine import smoke_solve

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def lambda_handler(event, context):
    if not isinstance(event, dict):
        raise ValueError("Expected a JSON object")

    if event.get("mode") != "smoke":
        raise ValueError("Unsupported execution mode")

    result = smoke_solve()
    request_id = getattr(context, "aws_request_id", "local")
    logger.info(
        json.dumps(
            {
                "event": "solver_completed",
                "requestId": request_id,
                "status": result["status"],
                "solveTimeMs": result["solveTimeMs"],
                "guestCount": len(result["assignments"]),
            }
        )
    )
    return result
