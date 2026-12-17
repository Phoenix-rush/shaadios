"""HTTP API v2 adapter. Cognito JWT authorizer required; no guest data logged."""
import base64
import json
import logging
import os
from functools import lru_cache

import boto3
from botocore.exceptions import ClientError
from contracts import normalize, InputError
from store import (get_store, dump, digest, bounded, partition, rev_key, job_key, uuid_text,
                   cancelled, PROBLEM_MAX, PREVIOUS_MAX, TERMINAL)

log = logging.getLogger(__name__)
log.setLevel(logging.INFO)


class HttpError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


def response(status, data):
    return {'statusCode': status, 'headers': {'content-type': 'application/json', 'cache-control': 'no-store'},
            'body': dump(data)}


def parse_body(event):
    raw = event.get('body') or '{}'
    if event.get('isBase64Encoded'):
        raw = base64.b64decode(raw, validate=True).decode('utf-8')
    if len(raw.encode()) > 128 * 1024:
        raise HttpError(413, 'Request exceeds 128 KiB')
    body = json.loads(raw)
    if not isinstance(body, dict):
        raise ValueError('Body must be an object')
    return body


def clean_problem(problem):
    if not isinstance(problem, dict):
        raise ValueError('problem must be an object')
    if 'previousAssignments' in problem:
        raise ValueError('previousAssignments is server-managed; omit it')
    # Strip unexpected top-level fields; keep only documented solver and display data.
    cleaned = {k: problem[k] for k in ('guests', 'tables', 'together', 'apart', 'locked') if k in problem}
    normalize(cleaned)
    bounded(cleaned, PROBLEM_MAX)
    return cleaned


def version_value(value):
    if type(value) is not int or not 0 <= value < 10**9:
        raise ValueError('expectedVersion must be a non-negative integer')
    return value


@lru_cache(maxsize=1)
def sfn():
    return boto3.client('stepfunctions')


def launch(owner, event_id, job_id):
    payload = {'owner': owner, 'eventId': event_id, 'jobId': job_id}
    # Stable across retries; unique for owner + event + job.
    name = digest(payload)
    try:
        sfn().start_execution(stateMachineArn=os.environ['WORKFLOW_ARN'], name=name, input=dump(payload))
    except ClientError as exc:
        if exc.response['Error']['Code'] != 'ExecutionAlreadyExists':
            raise
        # Same deterministic input/name; an earlier execution already exists.


def job_view(job, event_id, job_id):
    data = {'eventId': event_id, 'jobId': job_id, 'status': job['status'],
            'baseVersion': int(job['baseVersion']), 'updatedAt': job['updatedAt'],
            'pollUrl': f'/events/{event_id}/jobs/{job_id}'}
    if 'planVersion' in job:
        data['planVersion'] = int(job['planVersion'])
    if job['status'] in TERMINAL and 'resultJson' in job:
        candidate = json.loads(job['resultJson'])
        data['result'] = candidate if job['status'] in ('SUCCEEDED', 'INFEASIBLE', 'UNKNOWN') or (job['status'] == 'FAILED' and not candidate.get('accepted')) else None
    if job['status'] == 'FAILED' and 'failureCode' in job:
        data['failureCode'] = job['failureCode']
    return data


def route(event):
    claims = event.get('requestContext', {}).get('authorizer', {}).get('jwt', {}).get('claims', {})
    owner = claims.get('sub')
    if not owner:
        raise HttpError(401, 'Authentication required')
    uuid_text(owner)
    store = get_store()
    route_key = event.get('routeKey')
    params = event.get('pathParameters') or {}
    if route_key == 'POST /events':
        body = parse_body(event)
        event_id = uuid_text(body.get('eventId'))
        pk = partition(owner, event_id)
        problem = clean_problem(body.get('problem'))
        request_hash = digest(problem)
        try:
            store.create_event(pk, bounded(problem, PROBLEM_MAX), request_hash)
            return response(201, {'eventId': event_id, 'version': 0})
        except ClientError as exc:
            if not cancelled(exc):
                raise
            meta = store.get(pk, 'META')
            if not meta:
                raise
            if meta['createHash'] != request_hash:
                raise HttpError(409, 'Event ID already used for another payload')
            return response(200, {'eventId': event_id, 'version': int(meta['version'])})

    event_id = uuid_text(params.get('eventId'))
    pk = partition(owner, event_id)
    meta = store.get(pk, 'META')
    if not meta:
        raise HttpError(404, 'Event not found')
    current = int(meta['version'])
    if route_key in ('GET /events/{eventId}', 'GET /events/{eventId}/plans/{version}'):
        version = current if route_key == 'GET /events/{eventId}' else version_value(int(params['version']))
        plan = store.get(pk, rev_key(version))
        if not plan:
            raise HttpError(404, 'Plan not found')
        return response(200, {'eventId': event_id, 'version': version,
            'problem': json.loads(plan['problemJson']), 'result': json.loads(plan['resultJson'])})

    if route_key == 'GET /events/{eventId}/jobs/{jobId}':
        job_id = uuid_text(params.get('jobId'))
        job = store.get(pk, job_key(job_id))
        if not job:
            raise HttpError(404, 'Job not found')
        return response(200, job_view(job, event_id, job_id))

    if route_key != 'POST /events/{eventId}/solve':
        raise HttpError(404, 'Route not found')
    body = parse_body(event)
    job_id = uuid_text(body.get('jobId'))
    base = version_value(body.get('expectedVersion'))
    problem = clean_problem(body['problem']) if 'problem' in body else None
    # Request hash includes the intent, not mutable event state.
    request_hash = digest({'expectedVersion': base, 'problem': problem})
    job = store.get(pk, job_key(job_id))
    if not job:
        if current != base:
            raise HttpError(409, 'Stale event version; reload before submitting')
        prior = store.get(pk, rev_key(base))
        if not prior:
            raise RuntimeError('Current revision missing')
        if problem is None:
            problem = json.loads(prior['problemJson'])
        previous = (json.loads(prior['resultJson']) or {}).get('assignments') or {}
        try:
            store.enqueue(pk, job_id, base, bounded(problem, PROBLEM_MAX),
                          bounded(previous, PREVIOUS_MAX), request_hash)
        except ClientError as exc:
            if not cancelled(exc):
                raise
            job = store.get(pk, job_key(job_id))
            if not job:
                latest = store.get(pk, 'META')
                if latest and int(latest['version']) != base:
                    raise HttpError(409, 'Stale event version; reload before submitting')
                raise
        job = store.get(pk, job_key(job_id))
    if not job or job['requestHash'] != request_hash:
        raise HttpError(409, 'Job ID already used for another payload')
    if job['status'] not in TERMINAL:
        # Safe to replay POST with the same UUID after a launch/network failure.
        launch(owner, event_id, job_id)
    return response(200 if job['status'] in TERMINAL else 202, job_view(job, event_id, job_id))


def lambda_handler(event, context):
    try:
        return route(event)
    except HttpError as exc:
        return response(exc.status, {'error': exc.message})
    except (ValueError, TypeError, KeyError, InputError) as exc:
        # InputError messages are controlled by the contract validator. Avoid raw request values.
        return response(400, {'error': str(exc) if isinstance(exc, InputError) else 'Invalid request payload or identifier'})
    except ClientError as exc:
        log.error('aws_request_failed code=%s', exc.response['Error']['Code'])
        return response(503, {'error': 'AWS operation unavailable; retry same request'})
    except Exception as exc:
        log.error('api_failed type=%s', type(exc).__name__)
        return response(500, {'error': 'Internal error'})
