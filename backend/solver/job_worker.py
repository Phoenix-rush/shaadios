"""Two-stage workflow: compute a candidate, then publish it atomically."""
import json
import logging
from botocore.exceptions import ClientError
from store import get_store, partition, job_key, bounded, cancelled, TERMINAL, RESULT_MAX

log = logging.getLogger(__name__)
log.setLevel(logging.INFO)


def run(action, event, solve_fn=None):
    pk = partition(event['owner'], event['eventId'])
    jid = event['jobId']
    sk = job_key(jid)
    db = get_store()
    job = db.get(pk, sk)
    if not job:
        raise RuntimeError('Job not found')
    status = job['status']
    if status in TERMINAL:
        return {'status': status}
    if action == 'compute':
        if status == 'CANDIDATE':
            return {'status': status}
        meta = db.get(pk, 'META')
        if int(meta['version']) != int(job['baseVersion']):
            db.set_status(pk, jid, ['QUEUED', 'RUNNING'], 'STALE')
            return {'status': db.get(pk, sk)['status']}
        if not db.set_status(pk, jid, ['QUEUED', 'RUNNING'], 'RUNNING'):
            return {'status': db.get(pk, sk)['status']}
        problem = json.loads(job['problemJson'])
        problem['previousAssignments'] = json.loads(job['previousJson'])
        if solve_fn is None:
            from optimizer import solve as solve_fn
        result = solve_fn(problem, time_limit=20, workers=2)
        status = 'CANDIDATE' if result.get('accepted') and result['status'] in ('OPTIMAL', 'FEASIBLE') else (
            result['status'] if result['status'] in ('INFEASIBLE', 'UNKNOWN') else 'FAILED')
        # Independent validation is already performed by Chunk B solve().
        if status == 'CANDIDATE' and result.get('violations') != []:
            status = 'FAILED'
        try:
            encoded = bounded(result, RESULT_MAX)
        except ValueError:
            db.set_status(pk, jid, ['RUNNING'], 'FAILED', failureCode='RESULT_TOO_LARGE')
        else:
            db.set_status(pk, jid, ['RUNNING'], status, resultJson=encoded)
        final = db.get(pk, sk)['status']
        log.info('job_computed status=%s solverMs=%s guests=%s', final, result.get('solveTimeMs'),
                 len(result.get('assignments') or {}))
        return {'status': final}
    if action != 'publish' or status != 'CANDIDATE':
        raise RuntimeError('Unexpected workflow state')
    try:
        version = db.publish(pk, jid, job)
        log.info('job_published version=%s', version)
        return {'status': 'SUCCEEDED', 'planVersion': version}
    except ClientError as exc:
        if not cancelled(exc):
            raise
        latest_job = db.get(pk, sk)
        if latest_job['status'] in TERMINAL:
            return {'status': latest_job['status']}
        meta = db.get(pk, 'META')
        if int(meta['version']) != int(job['baseVersion']):
            db.set_status(pk, jid, ['CANDIDATE'], 'STALE')
            return {'status': db.get(pk, sk)['status']}
        # Transaction conflicts or throttling with unchanged version are retryable.
        raise
