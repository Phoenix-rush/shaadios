# ShaadiOS

**Winter wedding seating that keeps last-minute changes small.**

[Open ShaadiOS](https://shaadios.amplify.app/) · [Watch the demo on YouTube](https://youtu.be/yqjFzFpeskM) · [Explore a seating plan](https://shaadios.amplify.app/#preview) · [View benchmark results](docs/benchmarks/comparison-summary.md)

The place cards are printed. Twenty-four more guests confirm. Then a heater stops working.

At an outdoor winter wedding, a heated table may be essential for one guest and just a preference for another. A family might need to sit together near a wheelchair space. For the planner, the practical question is **whose place cards need to change?**

ShaadiOS gives planners and families a table-by-table answer. It checks seating rules, keeps as many existing guests at their tables as possible, and shows each change against the previous published plan.

[![ShaadiOS floor plan after 24 late RSVPs. Purple outlines mark table changes, green signs mark new guests, and the inspector shows Guest 190 moving from T05 to T25.](docs/showcase/floor-plan.png)](https://youtu.be/yqjFzFpeskM)

## Try the planner

The [public homepage](https://shaadios.amplify.app/) includes a recorded, three-stage preview. You can explore it and watch the video without an account. To run a new solve on AWS, use a verified account and synthetic guest data.

1. [Create an account](https://shaadios.amplify.app/#signup), enter the code sent by email, then [sign in](https://shaadios.amplify.app/#signin).
2. Choose **Load 400-guest sample** → **Generate seating**. Select a table on the floor plan to inspect the guests seated there.
3. Choose **+ 8 late RSVPs** three times, then **Re-optimize draft**. Open **Compare plans** to see new arrivals and moved guests separately.
4. Select heated table **T04**, choose **Disable heater**, then **Re-optimize draft** again. Check the optimization report and version history.
5. Use **Export CSV** to give the venue team the latest table assignments.

For a custom event, choose **New wedding**. Add guests manually or import a CSV, configure tables and wheelchair slots, then set pair rules or table locks. See [account access and recovery](docs/ACCOUNT_ACCESS.md) for sign-in help.

## What changed in one recorded wedding

| Published plan | Guests | Existing guests kept at their tables | Moved | Warmth preferences met | Hard violations |
| --- | ---: | ---: | ---: | ---: | ---: |
| v1 · 50 tables, 20 heated | 400 | — | — | 149/150 | 0 |
| [v2 · 24 extra guests](docs/showcase/late-rsvps.png) | 424 | 391/400 (97.75%) | 9 | 158/159 | 0 |
| [v3 · heater at T04 turned off](docs/showcase/heater-off.png) | 424 | 424/424 (100%) | 0 | 150/159 | 0 |

Guest 190 moved from T05 to T25 in v2. The 391 returning guests who kept their tables needed no new place cards. After the heater failed, eight fewer warmth preferences were met, but all required seating rules still held. That trade-off is visible in the report.

Each comparison uses the immediately preceding plan. New arrivals and guests who leave are excluded from the retention denominator. These results describe one recorded sample run. Different valid starting plans can produce different moves.

## How the solver decides

[OR-Tools CP-SAT](backend/solver/optimizer.py) creates one Boolean variable per eligible guest–table pair. Every guest must sit at exactly one active table. The model enforces seat capacity, wheelchair slots, required heat, table locks and keep-together or keep-apart rules.

A guest who **requires** heat can only sit at a heated table. A guest who **prefers** heat can sit elsewhere. When a previous plan exists, the solver uses eligible old assignments as search hints and maximizes

```text
(number of warmth preferences + 1) × retained guests + warmth preferences met
```

Keeping one more guest in place outweighs every possible gain in optional warmth. Among plans with the same number of moves, the solver favors the warmer one. On the first solve, only the warmth term contributes.

An [independent validator](backend/solver/validator.py) checks assignments before publication. A valid `FEASIBLE` result can publish without a proof of optimality. The app reports `minimumMovesProven` only for an `OPTIMAL` solve with returning guests. If a solve is infeasible, inconclusive, invalid or stale, the last published plan stays intact.

## Does a simpler repair work?

We ran **10 synthetic scenarios** on a Windows machine. Each started with 400 seated guests. We added eight RSVPs, three requiring heat, and disabled one heater in the same change. All three methods saw the same changed venue per seed. We counted moves against that seed’s original plan and independently validated each completed assignment.

| Method | Valid plans | Median moved | Range moved | Median local wall time |
| --- | ---: | ---: | ---: | ---: |
| Fresh CP-SAT solve, no previous plan | 10/10 | 386 | 380–394 | 2,501.63 ms |
| GreedyRepair-v1, one-hop repair | 6/10 | 3 | 0–3 | 2.33 ms |
| **ShaadiOS minimum-moves CP-SAT** | **10/10** | **3** | **0–15** | **2,316.78 ms** |

The greedy repair was much faster and matched CP-SAT's move count in all six cases it solved. In the four cases where it found no complete repair, ShaadiOS proved minimums of **7, 15, 11 and 5 moves** for seeds 0, 3, 6 and 8. The fresh solver optimized warmth without a reason to preserve previous assignments.

Move statistics include only valid plans. Wall times cover all attempts, exclude network and Lambda startup, and come from a local run with two CP-SAT workers and a 20-second solver budget. The scenarios have spare capacity and test one greedy heuristic. These measurements do not predict performance at every wedding.

[Method and raw code](backend/solver/benchmark.py) · [Per-seed results](docs/benchmarks/comparison-results.jsonl) · [Saved plans](docs/benchmarks/comparison-plans.jsonl.gz) · [Environment and source hashes](docs/benchmarks/comparison-meta.json)

## AWS architecture

```mermaid
flowchart TD
    Host["AWS Amplify Hosting"] -->|Serves React and TypeScript| UI["Planner in the browser"]
    UI <-->|Sign-up, verification and sign-in| Auth["Amazon Cognito"]
    UI -->|Access token and HTTPS| Gateway["API Gateway HTTP API"]
    Gateway -->|Authorized request| API["API Lambda"]
    API -->|Read plans and enqueue jobs| DB[("Amazon DynamoDB")]
    API -->|Start execution with job IDs| Workflow["AWS Step Functions Standard"]
    Workflow -->|Compute and publish| Worker["Solver Lambda"]
    Worker -->|Read snapshot and commit revision| DB
    ECR["Amazon ECR"] -.->|Container image| Worker
    ECR -.->|Same image with API handler| API
    Worker -->|Status and timing| Logs["Amazon CloudWatch Logs"]
```

- **Public and private paths.** The homepage uses bundled assets. Viewing the preview creates no jobs. API Gateway validates the Cognito token. The API uses the token subject as the owner of each wedding.
- **Asynchronous work.** A solve returns a job ID and polling URL. Step Functions orchestrates compute and publish. Lambda runs Python 3.12 and OR-Tools 9.14.6206 in a Linux x86-64 container. The UI can resume polling after an interruption.
- **Safe publication.** DynamoDB stores event state, job snapshots and immutable plan revisions under `OWNER#<subject>#EVENT#<eventId>`. One transaction checks the expected version, writes the next plan, advances the event and marks the job successful. If two jobs race, only one can publish against that version.
- **Retry safety.** Reusing a job ID with identical input resumes the same request. Reusing it with different input returns HTTP 409. An event belonging to another account returns 404.

<details>
<summary><strong>HTTP API and source map</strong></summary>

All routes require an access token. The server derives previous assignments from the persisted plan.

| Route | Purpose |
| --- | --- |
| `POST /events` | Create version 0 from an event UUID and problem. |
| `GET /events/{eventId}` | Read the current event and latest plan. |
| `POST /events/{eventId}/solve` | Submit a job UUID, expected version and optional updated problem. A pending job returns HTTP 202. |
| `GET /events/{eventId}/jobs/{jobId}` | Poll status, including `SUCCEEDED`, `INFEASIBLE`, `UNKNOWN`, `STALE` or `FAILED`. |
| `GET /events/{eventId}/plans/{version}` | Open a saved revision for comparison. |

[Frontend](frontend/src/App.tsx) · [Public page](frontend/src/Landing.tsx) · [API](backend/solver/api_handler.py) · [Job worker](backend/solver/job_worker.py) · [Transactions](backend/solver/store.py) · [AWS SAM template](template.yaml)

</details>

## Run locally

Use Python 3.12, Node.js 22.12 or newer and npm. Run the following Bash commands from the repository root. Local solver tests, the benchmark and the public homepage work without AWS credentials.

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/solver/requirements.txt pytest
python -m pytest -q backend/tests
```

On Windows with Git Bash, use `py -3.12 -m venv .venv` and `source .venv/Scripts/activate`.

**Run one local solve**

```bash
PYTHONPATH=backend/solver python - <<'PY'
import json
from pathlib import Path
from optimizer import solve

problem = json.loads(Path("events/solve-small.json").read_text())["problem"]
result = solve(problem)
print(result["status"], result["assignments"], result["violations"])
PY
```

**Repeat the comparison**, writing to a separate directory so the recorded evidence stays intact. Multi-worker search can produce different starting assignments on another machine.

```bash
python backend/solver/benchmark.py --compare --seeds 10 --save-plans --out-dir .venv/benchmarks
```

**Start the frontend**

```bash
cd frontend
npm ci
npm test
npm run build
npm run dev
```

Open [localhost:5173](http://localhost:5173/). The public page uses local images and fonts. Account actions and event creation require a configured AWS deployment. For those, set the three variables below in `frontend/.env.local` before starting Vite and allow the exact local origin on your own stack.

## Deploy your own copy on AWS

<details>
<summary><strong>Build the image, deploy with SAM and connect Amplify</strong></summary>

Use a separate development stack with credentials for your own account, AWS CLI, SAM CLI and Docker Buildx. Provisioning and running these resources can incur charges. The commands below create an ECR repository on the first run. For later releases, reuse it and push a new image tag.

```bash
# From the repository root
export AWS_REGION=ap-south-1
STACK=shaadios-dev
REPO=shaadios-dev
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
REGISTRY="$ACCOUNT.dkr.ecr.$AWS_REGION.amazonaws.com"
IMAGE="$REGISTRY/$REPO:$(date -u +%Y%m%d%H%M%S)"
aws ecr create-repository --repository-name "$REPO" --region "$AWS_REGION"
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$REGISTRY"
docker buildx build --platform linux/amd64 --provenance=false --push -t "$IMAGE" backend/solver
ORIGIN=http://localhost:5173
sam deploy --template-file template.yaml --stack-name "$STACK" --region "$AWS_REGION" \
  --capabilities CAPABILITY_IAM --resolve-s3 --confirm-changeset \
  --parameter-overrides SolverImageUri="$IMAGE" FrontendOrigin="$ORIGIN"
aws cloudformation describe-stacks --stack-name "$STACK" --region "$AWS_REGION" \
  --query 'Stacks[0].Outputs' --output table
```

| Vite build variable | CloudFormation output |
| --- | --- |
| `VITE_API_URL` | `ApiUrl` |
| `VITE_COGNITO_USER_POOL_ID` | `UserPoolId` |
| `VITE_COGNITO_CLIENT_ID` | `UserPoolClientId` |

1. Set these public identifiers in the local environment or Amplify build settings. Keep passwords, client secrets and AWS access keys out of all `VITE_*` variables.
2. Connect your repository in Amplify Hosting with app root `frontend`. The root [amplify.yml](amplify.yml) installs dependencies, runs tests, builds Vite and publishes `dist`.
3. For hosted access, set `ORIGIN` to the exact HTTPS hosting origin without a trailing slash. Repeat only the SAM deployment command using the same image URI. This template allows one browser origin at a time. Use a separate stack to retain a local development origin.
4. In a private browser window, test the public preview, email verification, sign-in, sample solve and re-optimization. The [cloud acceptance script](scripts/cloud_acceptance.py) exercises authenticated jobs with synthetic events on a configured stack.

</details>

## Scope and next steps

- The [input contract](backend/solver/contracts.py) supports up to 500 guests and 80 tables, subject to serialized payload limits. The planner assigns tables. Individual chair positions and physical walking routes remain venue decisions.
- A saved revision belongs to one planner. Unsaved drafts live in the browser. Use synthetic data on the public demo.
- Next priorities are per-user job limits, event deletion and retention controls, and clearer explanations when several constraints conflict. Monitor Cognito email delivery and AWS spend during public demos.

## Team Lard

**Mandip Chhetry · Salil Lakra · Chandrakant Chauhan · Pushkar Choudhary**

Built for [AWS Winter Hacks](https://www.wemakedevs.org/aws/winter) as part of the Bharat Builds Tour by WeMakeDevs and AWS Builder Center.
