# ShaadiOS — Chunk C integration patch

This patch overlays Chunk A + B. Keep existing `engine.py`, `optimizer.py`, `contracts.py`, `validator.py`, `benchmark.py`, all earlier tests and events. It replaces `template.yaml`, `backend/solver/Dockerfile`, `requirements.txt`, and `handler.py`. The optional TypeScript API client is a new file; review your frontend paths before copying. It does not deploy Amplify Hosting or implement the login screen.

## Design

- One DynamoDB table, on demand. PK = `OWNER#<Cognito sub>#EVENT#<event UUID>`. SK = `META`, `PLAN#0000000000` etc., or `JOB#<job UUID>`.
- Version 0 contains the initial problem and no result. Every successful solve increments version and atomically creates an immutable plan, updates the META pointer, and marks the job SUCCEEDED. Failed/infeasible/unknown/stale jobs never replace the confirmed plan.
- Each job stores its own bounded JSON problem, server-derived previous assignments, request hash and base version. Problem 96 KiB, previous 96 KiB, result 140 KiB; raw request 128 KiB. These are deliberately conservative application bounds, not AWS limits. No S3 required for this dataset.
- The Standard Step Functions workflow passes only owner/event/job IDs. Compute stores a candidate; Publish uses an atomic DynamoDB transaction. Retry paths cannot overwrite a terminal job. Two competing jobs based on the same version cannot both publish. A deterministic execution name makes re-submitting the same POST safe; a new intent needs a new UUID.
- API Gateway verifies Cognito JWT; owner comes from the authenticated `sub`, never from request JSON. Self-registration uses an email confirmation code. See [account access](ACCOUNT_ACCESS.md). This MVP is single-owner per wedding, not shared workspace RBAC. Use synthetic data only for demos. The two functions share an image but have separate execution roles and handler commands.

## API

Send `Authorization: Bearer <Cognito access token>` and JSON. IDs are canonical lowercase UUIDs (`crypto.randomUUID()` in browsers). All paths are relative to the API URL.

| Method/path | Body | Response |
|---|---|---|
| POST /events | `{eventId, problem}` | 201 `{eventId,version:0}`; same payload replay 200 |
| GET /events/{eventId} | none | 200 `{eventId,version,problem,result}` |
| POST /events/{eventId}/solve | `{jobId,expectedVersion,problem?}` | 202 job view or 200 terminal replay |
| GET /events/{eventId}/jobs/{jobId} | none | 200 job view |
| GET /events/{eventId}/plans/{version} | none | 200 immutable revision |

Omit `previousAssignments` from all API problem payloads; server derives it from the confirmed plan. Omitting `problem` in a solve reuses the current problem snapshot. A provided problem is the full proposed new snapshot, not a partial patch. Invalid input 400, unauthenticated 401, inaccessible resource 404, stale version / reused ID with different request 409, oversized body 413, retryable AWS failure 503. Job statuses: QUEUED, RUNNING, CANDIDATE, SUCCEEDED, INFEASIBLE, UNKNOWN, STALE, FAILED. Only SUCCEEDED is a published plan. Poll every ~1.5 seconds and re-fetch latest event on success or stale. No automatic retry with new job IDs; retain the exact original request for retries.

## Deploy (Bash, repository root)

```bash
source backend/solver/.venv/bin/activate
python -m pip install -r backend/solver/requirements.txt pytest
python -m pip check
python -m pytest -q backend/tests
python backend/solver/benchmark.py --event > events/solve-400.json
sam validate --template-file template.yaml --region ap-south-1
# If cfn-lint is installed, also run sam validate --lint --template-file template.yaml.
export AWS_REGION=ap-south-1 AWS_DEFAULT_REGION=ap-south-1 AWS_PAGER=''
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export ECR_REGISTRY="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
export REPO_URI="${ECR_REGISTRY}/shaadios-solver"
export TAG="chunk-c-$(date -u +%Y%m%d%H%M%S)"
docker build --platform linux/amd64 --provenance=false -t shaadios-solver:chunk-c backend/solver
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$ECR_REGISTRY"
docker tag shaadios-solver:chunk-c "${REPO_URI}:${TAG}"
docker push "${REPO_URI}:${TAG}"
sam deploy --template-file template.yaml --stack-name shaadios-solver --region "$AWS_REGION" --capabilities CAPABILITY_IAM --resolve-s3 --parameter-overrides SolverImageUri="${REPO_URI}:${TAG}" FrontendOrigin=http://localhost:5173 --no-confirm-changeset
```

Use the existing stack, not a new one. The template preserves SolverFunction and SolverLogGroup logical IDs. Review CloudFormation changes before deployment if you have modified the original template. Keep the old image tag for rollback. On Windows Git Bash, activate `.venv/Scripts/activate` instead. For hosted frontend, redeploy with `FrontendOrigin=https://<actual-amplify-host>` (exact origin, no trailing slash). One origin is allowed at a time by this template.

```bash
stack_output() { aws cloudformation describe-stacks --stack-name shaadios-solver --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text; }
export API_URL=$(stack_output ApiUrl)
export POOL_ID=$(stack_output UserPoolId)
export CLIENT_ID=$(stack_output UserPoolClientId)
export FUNCTION_NAME=$(stack_output SolverFunctionName)
aws lambda invoke --function-name "$FUNCTION_NAME" --payload fileb://events/smoke.json response.json
cat response.json
python scripts/cloud_acceptance.py --api "$API_URL" --pool "$POOL_ID" --client "$CLIENT_ID" --create-user
```

The acceptance script prompts for a strong password (12+ chars, uppercase/lowercase/number/symbol). `--create-user` creates or resets the demo user. Subsequent runs omit it. The CLI identity needs Cognito admin create/set-password permissions for provisioning. Never commit password, JWT, AWS credentials or raw guest data. The script tests real HTTP authorization, initial solve, replay, conflicting reuse, disruption, infeasibility, immutable history and concurrent submission. If the second concurrent POST receives 409 at enqueue rather than STALE at publish, rerun to exercise the latter. Also create a second planner and verify their GET on the first event returns 404.

## Frontend auth

The optional `frontend/src/lib/shaadiosApi.ts` expects an async access token getter. Use Amplify Auth v6 `configure` with userPoolId/userPoolClientId, `signIn` with `USER_PASSWORD_AUTH`, and `fetchAuthSession()` to supply the token. No account keys or passwords embedded in the frontend. Frontend should preserve the last successful plan during polling and only replace it after reading latest version. Store the event UUID in local storage if needed; do not treat it as authorization.

## Limits and known tradeoffs

- No listing/deletion endpoint, collaboration, manual candidate approval, or queue sweeper. Successful validated jobs auto-publish. Planner's unsaved draft stays on frontend. No Bedrock/Strands.
- DynamoDB and StartExecution are not a single atomic operation. If launch fails after job creation, API returns 503; replay the exact same POST to recover. Browser should keep job ID and request until terminal. A job left QUEUED without retry can remain queued. A workflow stopped externally, or a failed failure-marker write, can leave status pending; inspect Step Functions and manually resolve during hackathon. No claim of guaranteed exactly-once computation. Publication is version-conditional and atomic.
- Step Functions execution history contains opaque IDs, not problem/result payloads. Logs omit guest records. The DynamoDB data is encrypted at rest; no formal privacy/security audit.
- API throttling is a shared soft rate limit, not a cost cap. Monitor charges, keep data synthetic and remove resources after judging. The table has Retain deletion policy: explicitly delete it when no longer needed, along with ECR images, logs and any remaining stack resources.
- The patch was syntax checked and local mocked backend/validator tests passed. Docker build, pinned dependency installation, SAM transform, Cognito login, AWS permissions and real cloud workflow were not run in the authoring environment. Run your cloud acceptance script before claiming completion.
