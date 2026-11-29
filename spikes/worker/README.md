# Cloudflare Worker submission probe

The probe uses the existing synthetic Drive folder and spreadsheet. It accepts one designated test Gmail account with a direct Viewer share. Each attempt uses the same reserved photo ID and frozen expense, so submitting again should reuse both records. The Worker writes through the association owner's Google authorization.

## Prepare and deploy

Run from the repository root. Install from the lockfile if the dependencies are missing, then prepare the private configuration from the completed Google setup.

```sh
npm --prefix spikes/worker ci
npm --prefix spikes/worker run prepare:probe
npm --prefix spikes/worker run login
npm --prefix spikes/worker run deploy:probe
```

Use the association's Cloudflare account on Workers Free. Preparation verifies the owner and synthetic spreadsheet, reserves a photo ID, and writes `.local/worker-probe-secrets.json` with mode `0600`. Wrangler uploads its `PROBE_CONFIG` value as a Worker secret. If Google authorization has expired, run `node spikes/google-storage/authorize.mjs` before preparing again. The existing test inputs are reused. [Wrangler deploy options](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)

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
5. Check **CPU Time per execution**, **Subrequests**, and **Invocation statuses** for the Worker in the Cloudflare dashboard. The response counts Google API requests. A cold Google signing-key fetch is an additional subrequest. Compare the hosted measurements with the current Free limits. [Workers metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

The probe exercises one small synthetic receipt per expense. Production upload sizes, multiple photos, offline drafts, and the existing-folder selection flow remain separate tests.

## Local checks

```sh
npm --prefix spikes/worker test
npm --prefix spikes/worker run check:bundle
```

The browser regression test checks that a returned Google credential enables submission and that an invalid owner grant produces a reconnection message.

```sh
cd spikes/worker
PLAYWRIGHT_BROWSERS_PATH=../../.local/playwright-browsers npx playwright install chromium
npm run test:browser
```

The tests use signed fixture tokens and simulated Google endpoints to exercise Viewer submission, retries, and revoked access. The bundle check compiles for the Cloudflare Worker runtime. CPU and request limits are measured on the hosted Worker.
