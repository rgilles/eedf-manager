# Cloudflare Worker submission probe

The probe uses the existing synthetic Drive folder and spreadsheet. It accepts one designated test Gmail account with a direct Viewer share. Each attempt uses the same reserved photo ID and frozen expense, so submitting again should reuse both records. The Worker writes through the association owner's Google authorization.

Preparation verifies the owner identity and resolves the probe's tab ID. Google sign-in creates a signed application session in an HttpOnly, Secure, SameSite=Strict cookie. It expires within one hour and never outlives the Google credential. Reloading resumes a valid session; an expired session reloads the sign-in page to obtain a fresh challenge.

Each submission verifies the application session, refreshes owner authorization, checks the current Viewer share, and checks that the spreadsheet is still owned by the authorized account in the probe folder. Membership is checked on every submission, including while a session remains valid. Receipt and row writes retain their duplicate recovery checks. Full stored-result verification runs through the separate command below. Previously opened probe pages may still send their original Google credential directly.

## Prepare and deploy

Run from the repository root. Install from the lockfile if the dependencies are missing, then prepare the private configuration from the completed Google setup.

```sh
npm --prefix spikes/worker ci
npm --prefix spikes/worker run prepare:probe
npm --prefix spikes/worker run login
npm --prefix spikes/worker run deploy:probe
```

Use the association's Cloudflare account on Workers Free. Preparation verifies the owner and synthetic spreadsheet, reserves a photo ID, and writes `.local/worker-probe-secrets.json` with mode `0600`. It generates a private 256-bit session key in ignored `.local/worker-probe-session-key`, reusing it on later runs. Wrangler uploads `PROBE_CONFIG` and `PROBE_SESSION_KEY` as Worker secrets. If Google authorization has expired, run `node spikes/google-storage/authorize.mjs` before preparing again. The existing test inputs are reused. [Wrangler deploy options](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)

In Google Auth platform, open the existing Web application client. Add the deployed Worker origin, including `https://` and without a path, under **Authorized JavaScript origins**. Keep the local callback in **Authorized redirect URIs**. Add the second Gmail account as a Google Testing user if needed. Google Testing eligibility and Drive Viewer access are separate checks. [Google sign-in setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

## Renew the owner's Google authorization

If submission reports that the association owner must reconnect Google Drive, run the authorization helper and consent with the owner's account. Then prepare and deploy again to update the Worker's secret.

```sh
node spikes/google-storage/authorize.mjs
npm --prefix spikes/worker run prepare:probe
npm --prefix spikes/worker run deploy:probe
```

Google issues refresh tokens with a seven-day lifetime for external apps in Testing that request Drive access. Before production use, complete the OAuth production setup and obtain a new owner grant. [Google refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)

## Hosted validation

1. Share the synthetic Drive folder with the designated Gmail account as Viewer. Open the Worker in that account's browser profile and sign in with Google.
2. Click **Submit test expense**. Expect a receipt upload and an expense row. In Drive and Sheets, confirm that one synthetic photo is linked by ID from one expense row.
3. Click the same button again. Expect **already uploaded** and **already committed**. Verify the photo and row counts are unchanged.
4. As the owner, remove the test account's folder share. With the same browser sign-in still active, submit again. Expect a Viewer access error and the same records in Drive and Sheets.
5. Run the stored-result verification command below. It confirms owner identity, the probe's spreadsheet and tab, the receipt checksum, and exactly one matching receipt and expense row.
6. Check **CPU Time per execution**, **Subrequests**, and **Invocation statuses** for the Worker in the Cloudflare dashboard. Measure both sign-in and submission. The response counts Google storage API requests: five for a new expense and seven for a retry. A cold Google signing-key fetch occurs during sign-in. Compare the hosted measurements with the current Free limits. [Workers metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

```sh
npm --prefix spikes/worker run verify:probe
```

This verification reads the existing synthetic records. It can also run after removing the test account's share because it uses the association owner's authorization.

The probe exercises one small synthetic receipt per expense. Production upload sizes, multiple photos, offline drafts, and the existing-folder selection flow remain separate tests.

## CPU sampling

Restore the designated test account's direct Viewer share, reload the deployed probe, sign in, and select **Run 5 submission checks**. After a session-flow deployment, use a fresh sign-in so the measurement includes Google verification. The checks run sequentially against the saved expense and stop at the first failure. They reuse the same photo and expense identifiers.

After the checks finish, read the recent Cloudflare metrics from the repository root.

```sh
npm --prefix spikes/worker run metrics
```

An optional argument selects the time window in minutes, up to one day. The default is fifteen minutes. For example, `npm --prefix spikes/worker run metrics -- 120` includes the previous two hours. The command refreshes the existing Wrangler session and stores numeric observations in ignored `.local/worker-cpu-metrics.json`. It includes all Worker invocations, including page loads and Google sign-in, so separating sign-in from submission cannot hide an expensive login. Inspect the listed times when other tests or deployments occurred in the same window. Adaptive analytics may return fewer samples than requests.

The command exits with status `1` when a matching CPU p99 sample exceeds 10 ms or includes runtime errors. Status `2` means matching metrics are not available yet. These hosted measurements are the Free-plan check. The local CPU profiler is used to compare code paths. [Worker analytics](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/)

The 2026-11-29 session-flow sample passed: Google sign-in used 5.944 ms and five retries used 4.459–7.781 ms, with no runtime errors or duplicate records. This validates the synthetic fixture in that sample. Production receipt sizes and multiple-photo requests still need measurement. See [validation results](../google-storage/RESULTS.md).

## Local checks

```sh
npm --prefix spikes/worker test
npm --prefix spikes/worker run check:bundle
```

The browser regression test checks immediate submission after Google sign-in, five sequential retries, owner reconnection feedback, session persistence across reloads, and successful reauthentication after both cookies expire.

```sh
cd spikes/worker
PLAYWRIGHT_BROWSERS_PATH=../../.local/playwright-browsers npx playwright install chromium
npm run test:browser
```

The tests use signed fixture tokens and simulated Google endpoints to exercise Viewer submission, retries, and revoked access. The bundle check compiles for the Cloudflare Worker runtime. CPU and request limits are measured on the hosted Worker.
