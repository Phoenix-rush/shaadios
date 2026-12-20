# Account access

## First visit

1. Open the [planner](https://shaadios.amplify.app/), select **Create account**, and use an email address you control. Choose a password with at least 12 characters including uppercase, lowercase, a digit and a symbol.
2. Enter the six-digit email code. If you close the tab, select **Verify email**, enter the email again and use the latest code. Check your spam folder before requesting another message.
3. Sign in with that email and password. Select **Load 400-guest sample**, then **Generate seating**. This creates a new event for your account. Use synthetic data.
4. Use **Forgot password?** to reset a password via verified email. Old planner accounts without a verified email still need administrator help for recovery.

## Reloading and navigating

- **Home** or the ShaadiOS logo opens the introduction. **Open planner** returns to the same workspace. Switching pages keeps the current draft and active polling in memory.
- A full reload validates the current tab's refresh token with Cognito. With a valid session, the app reopens the last saved wedding in that tab. Unsubmitted guest edits are in memory and do not survive a full reload. Use **Job recovery** to resume an existing job.
- **Sign out** on either page clears this tab's session. An expired or rejected refresh token returns to sign-in. A temporary connection problem offers a retry. Browsers that block session storage require another sign-in after a reload.
- The refresh token and current event ID use tab-scoped `sessionStorage`. Access tokens stay in memory. Passwords, verification codes and guest lists are never written to Web Storage. Same-origin JavaScript can read session storage. Keep the application free of untrusted scripts and sign out on shared devices. This is local sign-out, not global server-side revocation.

## Account configuration

The existing Cognito pool allows self-registration and automatically verifies email. The app sends the normalized email as both the Cognito username and the email attribute for new accounts. Existing non-email handles keep their original case. No username alias, pool replacement, client secret, admin credentials or new Lambda image is needed.

Registration and confirmation do not grant API access. Signing in supplies the access token for API Gateway. The API continues to use the token subject for event ownership. Passwords, codes and tokens stay out of `localStorage`. The frontend keeps recent event and job IDs under the signed-in user's subject.

## Operator notes

Update the existing CloudFormation stack with the two changes under PlannerPool in template.yaml. Keep the current image URI and frontend origin. Check that the change set modifies the pool in place. Then publish the frontend through the existing Amplify branch with its existing VITE variables. Frontend deployment alone cannot turn on Cognito registration.

Use an incognito window with a fresh address. Try one incorrect code, verify with the correct code, then sign in and solve a sample. In a separate browser, sign in as a different planner. Opening the first user's event must return 404. Check the old planner still signs in. Do not publish credentials, verification codes or tokens.

Cognito's [default email quota](https://docs.aws.amazon.com/cognito/latest/developerguide/quotas.html) applies across the account. Resends and resets also use email. Use a verified SES sender with adequate sending capacity if usage grows. The resend timer is a UI convenience. Public users can generate billable solver jobs. Monitor usage and costs, and add server-side per-user limits before a broad launch.

To pause new registrations, set AllowAdminCreateUserOnly to true in the pool template and deploy that change. Existing accounts and plans remain. To restore the prior UI, revert the signup commit on the connected branch.
