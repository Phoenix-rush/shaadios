"""Local contract/transaction tests; no live AWS or OR-Tools required."""
import json
from pathlib import Path
from unittest.mock import Mock
import sys
from uuid import uuid4

import pytest
from botocore.exceptions import ClientError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'solver'))
import api_handler as api
import job_worker as worker
from store import Store, partition, rev_key, job_key, dump, bounded, digest

OWNER, EVENT, JOB = [str(uuid4()) for _ in range(3)]
PK = partition(OWNER, EVENT)
PROBLEM = {'guests': [{'id': 'G1'}], 'tables': [{'id': 'T1', 'capacity': 2}]}


def event(route, body=None, params=None, owner=OWNER):
    return {'routeKey': route, 'body': json.dumps(body or {}), 'pathParameters': params or {},
            'requestContext': {'authorizer': {'jwt': {'claims': {'sub': owner}}}}}


def payload(response):
    return json.loads(response['body'])


def job(status='QUEUED'):
    return {'status': status, 'baseVersion': 0, 'problemJson': dump(PROBLEM), 'previousJson': '{}',
            'requestHash': digest({'expectedVersion': 0, 'problem': None}), 'updatedAt': 'now'}


def test_publish_transaction_is_atomic():
    client = Mock()
    db = Store(client, 'table')
    row = job('CANDIDATE') | {'resultJson': '{"assignments":{"G1":"T1"}}'}
    assert db.publish(PK, JOB, row) == 1
    items = client.transact_write_items.call_args.kwargs['TransactItems']
    assert len(items) == 3
    assert items[0]['Update']['ConditionExpression'] == '#v = :base'
    assert items[0]['Update']['ExpressionAttributeValues'][':base'] == {'N': '0'}
    assert items[1]['Put']['Item']['SK'] == {'S': rev_key(1)}
    assert items[1]['Put']['ConditionExpression'] == 'attribute_not_exists(PK)'
    assert items[2]['Update']['ConditionExpression'] == '#s = :ready AND baseVersion = :base'


def test_enqueue_checks_version_and_new_job():
    client = Mock()
    Store(client, 'table').enqueue(PK, JOB, 4, '{}', '{}', 'hash')
    actions = client.transact_write_items.call_args.kwargs['TransactItems']
    assert actions[0]['ConditionCheck']['ExpressionAttributeValues'][':v'] == {'N': '4'}
    assert actions[1]['Put']['Item']['SK'] == {'S': job_key(JOB)}
    assert actions[1]['Put']['ConditionExpression'] == 'attribute_not_exists(PK)'


def test_create_revision_zero():
    client = Mock()
    Store(client, 'table').create_event(PK, '{}', 'hash')
    actions = client.transact_write_items.call_args.kwargs['TransactItems']
    assert actions[0]['Put']['Item']['version'] == {'N': '0'}
    assert actions[1]['Put']['Item']['resultJson'] == {'S': 'null'}


def test_payload_limit_utf8():
    with pytest.raises(ValueError):
        bounded('é' * 10, 10)


def test_server_managed_previous():
    with pytest.raises(ValueError):
        api.clean_problem(PROBLEM | {'previousAssignments': {'G1': 'T1'}})


def test_unauthorized():
    response = api.lambda_handler(event('POST /events', owner=None), None)
    assert response['statusCode'] == 401


def test_owner_partition_isolated(monkeypatch):
    db = Mock(); db.get.return_value = None
    monkeypatch.setattr(api, 'get_store', lambda: db)
    other = str(uuid4())
    response = api.lambda_handler(event('GET /events/{eventId}', params={'eventId': EVENT}, owner=other), None)
    assert response['statusCode'] == 404
    db.get.assert_called_once_with(partition(other, EVENT), 'META')


def test_stale_post_rejected(monkeypatch):
    db = Mock(); db.get.side_effect = [{'version': 2}, None]
    monkeypatch.setattr(api, 'get_store', lambda: db)
    response = api.lambda_handler(event('POST /events/{eventId}/solve', {'jobId': JOB, 'expectedVersion': 0}, {'eventId': EVENT}), None)
    assert response['statusCode'] == 409
    db.enqueue.assert_not_called()


def test_replay_restarts_pending_job_without_enqueue(monkeypatch):
    db = Mock(); db.get.side_effect = [{'version': 0}, job()]
    launch = Mock()
    monkeypatch.setattr(api, 'get_store', lambda: db)
    monkeypatch.setattr(api, 'launch', launch)
    response = api.lambda_handler(event('POST /events/{eventId}/solve', {'jobId': JOB, 'expectedVersion': 0}, {'eventId': EVENT}), None)
    assert response['statusCode'] == 202
    db.enqueue.assert_not_called()
    launch.assert_called_once_with(OWNER, EVENT, JOB)


def test_same_job_id_different_payload_rejected(monkeypatch):
    db = Mock(); db.get.side_effect = [{'version': 0}, job()]
    monkeypatch.setattr(api, 'get_store', lambda: db)
    response = api.lambda_handler(event('POST /events/{eventId}/solve', {'jobId': JOB, 'expectedVersion': 0, 'problem': PROBLEM}, {'eventId': EVENT}), None)
    assert response['statusCode'] == 409


def test_compute_uses_server_snapshot_and_stages_candidate(monkeypatch):
    db = Mock(); db.get.side_effect = [job(), {'version': 0}, {'status': 'CANDIDATE'}]
    db.set_status.return_value = True
    monkeypatch.setattr(worker, 'get_store', lambda: db)
    solve = Mock(return_value={'status': 'OPTIMAL', 'accepted': True, 'violations': [], 'assignments': {'G1': 'T1'}})
    assert worker.run('compute', {'owner': OWNER, 'eventId': EVENT, 'jobId': JOB}, solve) == {'status': 'CANDIDATE'}
    assert solve.call_args.args[0]['previousAssignments'] == {}
    assert db.set_status.call_args.args[3] == 'CANDIDATE'


def test_publish_stale_loser(monkeypatch):
    db = Mock(); db.get.side_effect = [job('CANDIDATE'), job('CANDIDATE'), {'version': 1}, {'status': 'STALE'}]
    db.publish.side_effect = ClientError({'Error': {'Code': 'TransactionCanceledException', 'Message': 'cancelled'}}, 'TransactWriteItems')
    monkeypatch.setattr(worker, 'get_store', lambda: db)
    assert worker.run('publish', {'owner': OWNER, 'eventId': EVENT, 'jobId': JOB}) == {'status': 'STALE'}
    db.set_status.assert_called_once_with(PK, JOB, ['CANDIDATE'], 'STALE')


def test_terminal_publish_replay_no_writes(monkeypatch):
    db = Mock(); db.get.return_value = job('SUCCEEDED')
    monkeypatch.setattr(worker, 'get_store', lambda: db)
    assert worker.run('publish', {'owner': OWNER, 'eventId': EVENT, 'jobId': JOB}) == {'status': 'SUCCEEDED'}
    db.publish.assert_not_called()
