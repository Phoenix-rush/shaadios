"""Run authenticated live API acceptance. Synthetic events only. No secrets printed."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from getpass import getpass
import json
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

import boto3

TERMINAL = {'SUCCEEDED', 'FAILED', 'STALE', 'INFEASIBLE', 'UNKNOWN'}


def uid():
    return str(uuid4())


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--api', required=True)
    p.add_argument('--pool', required=True)
    p.add_argument('--client', required=True)
    p.add_argument('--username', default='planner-demo')
    p.add_argument('--region', default='ap-south-1')
    p.add_argument('--problem', default='events/solve-400.json')
    p.add_argument('--create-user', action='store_true')
    args = p.parse_args()
    c = boto3.client('cognito-idp', region_name=args.region)
    password = getpass('Planner password (not logged): ')
    if args.create_user:
        try:
            c.admin_create_user(UserPoolId=args.pool, Username=args.username, TemporaryPassword=password, MessageAction='SUPPRESS')
        except c.exceptions.UsernameExistsException:
            pass
        c.admin_set_user_password(UserPoolId=args.pool, Username=args.username, Password=password, Permanent=True)
    auth = c.initiate_auth(ClientId=args.client, AuthFlow='USER_PASSWORD_AUTH',
                           AuthParameters={'USERNAME': args.username, 'PASSWORD': password})
    token = auth['AuthenticationResult']['AccessToken']

    def request(method, path, body=None, authenticated=True):
        headers = {'Content-Type': 'application/json'}
        if authenticated:
            headers['Authorization'] = f'Bearer {token}'
        req = Request(args.api.rstrip('/') + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers=headers)
        try:
            with urlopen(req, timeout=35) as r:
                return r.status, json.loads(r.read())
        except HTTPError as e:
            return e.code, json.loads(e.read())

    def submit(eid, base, problem=None, jid=None):
        body = {'expectedVersion': base, 'jobId': jid or uid()}
        if problem is not None:
            body['problem'] = problem
        status, data = request('POST', f'/events/{eid}/solve', body)
        return status, data, body

    def wait(data):
        deadline = time.monotonic() + 240
        while time.monotonic() < deadline:
            code, job = request('GET', data['pollUrl'])
            assert code == 200, (code, job)
            if job['status'] in TERMINAL:
                return job
            time.sleep(1.5)
        raise RuntimeError('Polling exceeded 240 seconds; inspect workflow and retry the original POST if QUEUED')

    with open(args.problem) as f:
        problem = json.load(f)
    problem = problem.get('problem', problem)
    problem.pop('previousAssignments', None)
    eid = uid()
    print('Synthetic event:', eid, flush=True)
    code, _ = request('POST', '/events', {'eventId': eid, 'problem': problem}, authenticated=False)
    assert code in (401, 403), code
    code, event = request('POST', '/events', {'eventId': eid, 'problem': problem})
    assert code == 201 and event['version'] == 0, (code, event)
    print('PASS auth and event creation', flush=True)
    code, initial, body = submit(eid, 0)
    assert code == 202, (code, initial)
    done = wait(initial)
    assert done['status'] == 'SUCCEEDED' and done['planVersion'] == 1, done
    assert len(done['result']['assignments']) == len(problem['guests'])
    assert done['result']['violations'] == []
    print('PASS initial solve, guests:', len(done['result']['assignments']), flush=True)
    code, replay = request('POST', f'/events/{eid}/solve', body)
    assert code == 200 and replay['planVersion'] == 1
    code, _ = request('POST', f'/events/{eid}/solve', body | {'expectedVersion': 1})
    assert code == 409
    print('PASS same-key replay and conflicting payload', flush=True)
    changed = deepcopy(problem)
    changed['guests'] += [{'id': f'ACCEPTANCE_NEW{i}', 'requiresWarm': i < 3} for i in range(8)]
    next(t for t in changed['tables'] if t.get('heated'))['heated'] = False
    code, queued, _ = submit(eid, 1, changed)
    assert code == 202, (code, queued)
    done2 = wait(queued)
    assert done2['status'] == 'SUCCEEDED' and done2['planVersion'] == 2, done2
    assert done2['result']['violations'] == []
    print('PASS disruption metrics:', done2['result']['metrics'], flush=True)
    impossible = deepcopy(changed)
    for t in impossible['tables']:
        t['active'] = False
    code, queued, _ = submit(eid, 2, impossible)
    assert code == 202, (code, queued)
    failure = wait(queued)
    assert failure['status'] == 'INFEASIBLE', failure
    code, latest = request('GET', f'/events/{eid}')
    assert code == 200 and latest['version'] == 2 and latest['result']['assignments'] == done2['result']['assignments']
    print('PASS infeasible leaves latest confirmed plan unchanged', flush=True)
    with ThreadPoolExecutor(max_workers=2) as ex:
        results = list(ex.map(lambda _: submit(eid, 2, changed), range(2)))
    states = []
    for code, data, _ in results:
        assert code in (202, 409), (code, data)
        states.append(wait(data)['status'] if code == 202 else 'REJECTED_STALE')
    assert states.count('SUCCEEDED') == 1 and all(s in ('SUCCEEDED', 'STALE', 'REJECTED_STALE') for s in states), states
    code, latest = request('GET', f'/events/{eid}')
    assert code == 200 and latest['version'] == 3
    code, old = request('GET', f'/events/{eid}/plans/1')
    assert code == 200 and old['result']['assignments'] == done['result']['assignments']
    print('PASS concurrency:', states, '; immutable revision 1 preserved', flush=True)
    if 'STALE' not in states:
        print('NOTE: second request rejected at enqueue; rerun to exercise stale publish branch', flush=True)
    print('ALL CLOUD ACCEPTANCE ASSERTIONS PASSED', flush=True)


if __name__ == '__main__':
    main()
