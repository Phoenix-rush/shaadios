"""DynamoDB persistence. Immutable revisions, job snapshots and CAS publication."""
import hashlib
import json
import os
from datetime import datetime, timezone
from functools import lru_cache
from uuid import UUID

import boto3
from boto3.dynamodb.types import TypeSerializer, TypeDeserializer
from botocore.exceptions import ClientError

TERMINAL = frozenset({'SUCCEEDED', 'INFEASIBLE', 'UNKNOWN', 'FAILED', 'STALE'})
PROBLEM_MAX = 96 * 1024
PREVIOUS_MAX = 96 * 1024
RESULT_MAX = 140 * 1024


def now():
    return datetime.now(timezone.utc).isoformat()


def dump(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def digest(value):
    return hashlib.sha256(dump(value).encode()).hexdigest()


def bounded(value, limit):
    encoded = dump(value)
    if len(encoded.encode()) > limit:
        raise ValueError(f'Payload exceeds application limit of {limit} bytes')
    return encoded


def uuid_text(value):
    if not isinstance(value, str) or str(UUID(value)) != value:
        raise ValueError('Expected canonical lowercase UUID')
    return value


def partition(owner, event_id):
    return f'OWNER#{uuid_text(owner)}#EVENT#{uuid_text(event_id)}'


def rev_key(version):
    return f'PLAN#{version:010d}'


def job_key(job_id):
    return 'JOB#' + uuid_text(job_id)


def serialize(data):
    ser = TypeSerializer()
    return {k: ser.serialize(v) for k, v in data.items()}


def deserialize(data):
    de = TypeDeserializer()
    return {k: de.deserialize(v) for k, v in data.items()}


def conditional(exc):
    return exc.response['Error']['Code'] == 'ConditionalCheckFailedException'


def cancelled(exc):
    return exc.response['Error']['Code'] == 'TransactionCanceledException'


class Store:
    def __init__(self, client, table):
        self.client, self.table = client, table

    def key(self, pk, sk):
        return serialize({'PK': pk, 'SK': sk})

    def get(self, pk, sk):
        response = self.client.get_item(TableName=self.table, Key=self.key(pk, sk), ConsistentRead=True)
        return deserialize(response['Item']) if 'Item' in response else None

    def put_action(self, item):
        return {'Put': {'TableName': self.table, 'Item': serialize(item),
                        'ConditionExpression': 'attribute_not_exists(PK)'}}

    def transact(self, *actions):
        self.client.transact_write_items(TransactItems=list(actions))

    def create_event(self, pk, problem, request_hash):
        stamp = now()
        self.transact(
            self.put_action(dict(PK=pk, SK='META', version=0, createHash=request_hash, updatedAt=stamp)),
            self.put_action(dict(PK=pk, SK=rev_key(0), problemJson=problem, resultJson='null', createdAt=stamp)))

    def enqueue(self, pk, job_id, version, problem, previous, request_hash):
        stamp = now()
        self.transact(
            {'ConditionCheck': {'TableName': self.table, 'Key': self.key(pk, 'META'),
                'ConditionExpression': '#v = :v', 'ExpressionAttributeNames': {'#v': 'version'},
                'ExpressionAttributeValues': serialize({':v': version})}},
            self.put_action(dict(PK=pk, SK=job_key(job_id), status='QUEUED', baseVersion=version,
                problemJson=problem, previousJson=previous, requestHash=request_hash, createdAt=stamp, updatedAt=stamp)))

    def set_status(self, pk, job_id, allowed, status, **fields):
        """CAS transition. Return False if another invocation already advanced the job."""
        names = {'#s': 'status', '#u': 'updatedAt'}
        values = {':new': status, ':now': now()}
        allowed_tokens = []
        for i, old in enumerate(allowed):
            token = f':old{i}'
            values[token] = old
            allowed_tokens.append(token)
        assignments = ['#s = :new', '#u = :now']
        for i, (key, value) in enumerate(fields.items()):
            names[f'#f{i}'] = key
            values[f':f{i}'] = value
            assignments.append(f'#f{i} = :f{i}')
        try:
            self.client.update_item(TableName=self.table, Key=self.key(pk, job_key(job_id)),
                UpdateExpression='SET ' + ', '.join(assignments),
                ConditionExpression='#s IN (' + ', '.join(allowed_tokens) + ')',
                ExpressionAttributeNames=names, ExpressionAttributeValues=serialize(values))
            return True
        except ClientError as exc:
            if conditional(exc):
                return False
            raise

    def publish(self, pk, job_id, job):
        """Exactly one winner per baseVersion. All three writes succeed or none do."""
        base = int(job['baseVersion'])
        version, stamp = base + 1, now()
        self.transact(
            {'Update': {'TableName': self.table, 'Key': self.key(pk, 'META'),
                'UpdateExpression': 'SET #v = :next, updatedAt = :now', 'ConditionExpression': '#v = :base',
                'ExpressionAttributeNames': {'#v': 'version'},
                'ExpressionAttributeValues': serialize({':next': version, ':base': base, ':now': stamp})}},
            self.put_action(dict(PK=pk, SK=rev_key(version), problemJson=job['problemJson'],
                resultJson=job['resultJson'], createdAt=stamp, jobId=job_id)),
            {'Update': {'TableName': self.table, 'Key': self.key(pk, job_key(job_id)),
                'UpdateExpression': 'SET #s = :done, planVersion = :next, updatedAt = :now',
                'ConditionExpression': '#s = :ready AND baseVersion = :base',
                'ExpressionAttributeNames': {'#s': 'status'},
                'ExpressionAttributeValues': serialize({':done': 'SUCCEEDED', ':ready': 'CANDIDATE',
                    ':next': version, ':base': base, ':now': stamp})}})
        return version


@lru_cache(maxsize=1)
def get_store():
    return Store(boto3.client('dynamodb'), os.environ['TABLE_NAME'])
