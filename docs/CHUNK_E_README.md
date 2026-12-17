# ShaadiOS — Chunk E: React planner workspace

This patch overlays `frontend/` and adds `amplify.yml` at the repository root. It does not replace the backend, deployed stack, solver image, or the integration fixes applied in Chunk C. It uses the actual event-scoped HTTP API, Cognito and asynchronous workflow already deployed in Chunk C. The only bundled data is a synthetic input dataset, generated using Chunk B's seed-42 benchmark generator (400 guests, 50 tables, 500 seats). All seating assignments, job outcomes and metrics shown in the workspace come from AWS responses. No demo credentials or tokens are included.

## 1. Local installation

Run from the repository root. Review any existing frontend work before overlaying the archive. Node 22.12+ (22 LTS recommended), npm, and a provisioned Cognito planner with a permanent password are required.

```bash
cd frontend
cp .env.example .env.local
npm install
npm test
npm run build
npm run dev
```

Open `http://localhost:5173` (not `127.0.0.1`; the deployed API allows the exact origin). `.env.example` already contains the public identifiers supplied for the existing deployment. Adjust them if your CloudFormation outputs changed. Never put AWS credentials, a Cognito password, or a JWT in a VITE variable: all VITE variables are public in the bundle. Commit the newly generated `frontend/package-lock.json` after installation. Use `npm ci` for subsequent installs and hosting. The package registry was inaccessible in the code authoring environment, so a lockfile could not be generated here and a real Vite build remains a local acceptance step.

The existing `planner-demo` account created by `scripts/cloud_acceptance.py` should work with the permanent password previously chosen by your team. Do not share it in public or record it in your video. If a separate account is desired, use the AWS Cognito console to create a user and set a permanent password through an authorized administrator. The UI intentionally does not support public signup, temporary-password challenges, MFA challenges, password recovery, or account administration. It uses the existing public app client's `USER_PASSWORD_AUTH` and `REFRESH_TOKEN_AUTH` configuration. Tokens remain in browser memory and refresh while the tab is open; refresh/reload requires login again. Sign-out clears local tokens but does not revoke them server-side. Only recent event/job IDs are stored in localStorage, keyed by the Cognito subject; no guest records, passwords or tokens are stored there. Cognito JWT validation and ownership are enforced by the backend, not the browser.

## 2. Use the workspace

1. Sign in, then click **Load 400-guest sample**. This creates a fresh AWS event (version 0). You can instead start a blank event or open an existing event UUID owned by your account.
2. Click **Generate seating**. The UI submits a job, polls status and reads the published revision only when the server reports `SUCCEEDED`. Version 1 should show 400 assigned guests if the solve succeeds. Numbers are not prefilled.
3. Click a table to inspect actual assigned guests and their heating/access requirements. The SVG is a schematic table-level floor plan grouped by heat status, not a surveyed venue or individual chair layout.
4. In **Last-minute changes**, add eight synthetic late RSVPs and select a heated table to disable. The published plan remains visible while you edit. Click **Re-optimize draft**; the API derives the previous assignments from the confirmed revision. Inspect the real preservation metrics and **Compare plans** section. Benchmark figures may vary with the solved plan and chosen heater.
5. Guest editor supports search, pagination, adding/removing guests, names, warm requirements/preferences, wheelchair requirements and CSV import. CSV replaces the guest list and clears referencing rules and locks after confirmation. Table editor supports capacity, heating, access, wheelchair slots, open/closed state and add/remove. Constraints editor supports together/apart pairs and explicit locked assignments. Removing a guest/table clears referencing rules as appropriate.
6. History reads immutable revisions from AWS; CSV export downloads the selected plan. Spreadsheet formula prefixes are escaped on export.
7. For an infeasibility test, turn off all heated tables while guests require heat. Submit. The UI must display `INFEASIBLE` and keep the previous published version. Reset the draft afterward.

CSV example:

```csv
id,name,requiresWarm,prefersWarm,requiresWheelchair
G001,Guest One,true,true,false
G002,Guest Two,false,true,true
G003,Guest Three,false,false,false
```

## 3. Failure and recovery behavior

- `FEASIBLE` means a validated solution, not proven optimal. The interface reports minimum movement as proven only when the API returns `minimumMovesProven: true`.
- `INFEASIBLE`, `UNKNOWN` and `FAILED` do not replace the displayed published plan. `STALE` prompts the planner to reload the latest revision. Local edits are not automatically merged.
- A failed/ambiguous POST keeps its original event/job ID and payload in memory. **Retry same request** replays exactly that request. A new job ID is not generated by retry. **Resume job** reads the existing job by ID and polls it; it does not enqueue a new job. Polling times out after roughly four minutes (individual network requests may extend that) and can be resumed. The original job ID is saved locally for reopening the event after login. Full request payload is not persisted across reload; if a job was never created or launched and the exact payload is lost, recover by checking the current version before submitting again. Stop tracking does not cancel a server job and requires reload before another solve. There is no cancellation API in Chunk C.
- If a job succeeds but the final plan read fails, use **Reload latest**. A simultaneous job may have published a later revision: the dashboard shows the latest persisted state, not a fabricated result for the first job.
- `401/403`: sign out and sign in again; confirm Cognito configuration. `409`: reload latest or resolve an ID conflict. `413`: reduce payload. `503` or network failure: retry the same pending request. Browser CORS errors may look like `Failed to fetch`; inspect DevTools Network and use the preflight command below.

## 4. Deploy to Amplify Hosting (Git repository, existing backend)

1. Commit the frontend patch, generated lockfile and root `amplify.yml`; do not commit `.env.local`. Push to the chosen branch. The build spec runs `npm ci`, tests and Vite build, and publishes `frontend/dist` relative to the app root.
2. In AWS Amplify Hosting, connect the GitHub repository and branch. Select the monorepo app root `frontend` and confirm `AMPLIFY_MONOREPO_APP_ROOT=frontend`. The root `amplify.yml` supplies the build specification. Use the existing AWS account; do not create another Cognito or backend environment. If the Node image differs, ensure Node 22.12+ and review the build logs.
3. In Hosting environment variables set `VITE_API_URL`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID` to the current CloudFormation outputs (example in `.env.example`). Redeploy after changes. The app has no custom URL routes; no SPA rewrite is needed for this version.
4. Copy the actual deployed **HTTPS origin**, no trailing slash or path, and update the existing SAM stack's `FrontendOrigin` parameter. The existing template accepts one origin; do not deploy the original Chunk C template from the earlier ZIP because your integration fixes must be preserved. Use the current repo's fixed `template.yaml`.

```bash
# From repository root; use your existing AWS CLI profile/credentials.
export AWS_REGION=ap-south-1
export AWS_DEFAULT_REGION=ap-south-1
export HOSTED_ORIGIN='https://<actual-amplify-hostname>'
export IMAGE_URI=$(aws cloudformation describe-stacks \
  --stack-name shaadios-solver \
  --query "Stacks[0].Parameters[?ParameterKey=='SolverImageUri'].ParameterValue | [0]" \
  --output text)
# Verify IMAGE_URI is the current Chunk C image; do not proceed if None/empty.
echo "$IMAGE_URI"
sam deploy --template-file template.yaml \
  --stack-name shaadios-solver --region "$AWS_REGION" \
  --capabilities CAPABILITY_IAM --resolve-s3 \
  --parameter-overrides SolverImageUri="$IMAGE_URI" FrontendOrigin="$HOSTED_ORIGIN"
```

Review the change set. This should update the API's CORS configuration without replacing the existing solver or losing data. If using a different deployed template, preserve any additional parameters. Switching the only allowed origin to Amplify means local browser calls will no longer be allowed unless you change CORS again or deliberately extend the template to accept both exact origins. Never use a wildcard merely to bypass configuration.

Check preflight (this is not an authenticated data call):

```bash
curl -i -X OPTIONS 'https://0idjmiyv54.execute-api.ap-south-1.amazonaws.com/events' \
  -H "Origin: $HOSTED_ORIGIN" \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: authorization,content-type'
```

Expect a successful preflight with `access-control-allow-origin` matching the hosted origin and headers/methods permitted. Then use a fresh browser session to sign in and complete the acceptance checklist. API Gateway performs Cognito JWT validation. No IAM access keys are sent by this SPA. The frontend uses the Cognito public JSON API over HTTPS; actual browser CORS and auth were not independently exercised by the code author.

Official documentation consulted:
- https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_InitiateAuth.html
- https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html
- https://docs.aws.amazon.com/amplify/hosting/userguide/monorepo-configuration.html
- https://docs.aws.amazon.com/amplify/hosting/userguide/yml-specification-syntax.html

## 5. Acceptance gates (complete before marking Chunk E cloud-verified)

- [ ] `npm install` and `npm run build` pass with actual React/Vite dependencies; commit lockfile.
- [ ] `npm test` passes all 14 tests.
- [ ] Real Cognito login works; incorrect credentials fail; sign-out returns to login.
- [ ] Create sample via real API, then generate a validated 400-guest plan.
- [ ] Floor plan and table inspector match server assignments; guest/table edits update only the draft.
- [ ] Eight late RSVPs + heater loss publish a new plan with measured real movement; compare revisions.
- [ ] Infeasible draft leaves the previous plan visible and persisted.
- [ ] Retry same job ID after a network interruption; resume from original job ID; no duplicate publication.
- [ ] Stale-version test across two tabs produces a reload prompt; no silent data overwrite.
- [ ] History and CSV export show actual persisted versions.
- [ ] Hosted Amplify URL works in a fresh browser; CORS, login and job polling all pass.
- [ ] Inspect on laptop and mobile-width viewports; run keyboard navigation and check browser console.

## 6. What was verified here vs. pending

**Verified in the code authoring environment:** actual Chunk B/C source inspected; sample generated using the existing benchmark generator and its independent validator; strict TypeScript check for the dependency-free `src/lib` modules; TSX parser/transpilation and a structural check with a temporary React type shim (not equivalent to checking against actual React types); 14/14 Node tests pass, with mocked HTTP only in tests. The application itself has no mock network layer or mock assignment data.

**Not verified here:** npm dependency resolution/lockfile, actual React typecheck, production Vite build, browser rendering, live Cognito login, live AWS calls from the browser, Amplify deployment, or hackathon rules/student eligibility. npm registry DNS failed in this environment. The user-reported Chunk C cloud verification is not independent verification by the code author. The UI is a hackathon MVP, not an audited production system. Names in the sample are synthetic; use synthetic data in demos and do not expose real guest PII or access credentials. Authentication uses the existing password-only app client and does not support MFA or password challenges. Strands/Bedrock are deliberately excluded.
