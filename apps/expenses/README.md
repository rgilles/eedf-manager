# Expense application

The first implementation of [issue #1](https://github.com/rgilles/eedf-manager/issues/1) is a buildless JavaScript PWA hosted on Cloudflare Workers. Drive stores receipts and Sheets stores expense rows and translated choices. No database or paid subscription is used.

## Run locally

Use Node 24 or newer. From the repository root:

```sh
npm --prefix apps/expenses ci
npm --prefix apps/expenses run prepare
WRANGLER_LOG_PATH=../../.local/expense-dev.log npm --prefix apps/expenses run dev
```

The preparation command reuses the owner authorization saved by `spikes/google-storage/authorize.mjs`, verifies that account, and creates a dedicated **EEDF — Expenses** folder and a central spreadsheet. It saves setup identifiers before creating files so another run can find an artifact whose acknowledgement was lost. Existing expense rows and administrator choices are preserved on reruns. Secrets remain in ignored `.local/expense-app-secrets.json`, `.local/expense-app-session-key`, and `apps/expenses/.dev.vars`, with mode `0600`.

Share the new folder directly with approved Gmail members as **Viewer**. Add `http://localhost` and `http://localhost:8788` to the existing Web OAuth client's authorized JavaScript origins. The local app is at `http://localhost:8788`. The Google client must use a JavaScript origin, without a path. [Google setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

## Deploy and finish owner setup

The first deployment is available at [the expense application](https://eedf-expenses.eedf-expense-worker-probe.workers.dev). Finish owner setup before testing sign-in and submission.

```sh
WRANGLER_LOG_PATH=../../.local/expense-deploy.log npm --prefix apps/expenses run deploy
bash apps/expenses/setup.sh
```

The wizard covers direct Viewer sharing, the deployed JavaScript origin, and the first browser submission. The deployed app is a separate Worker named `eedf-expenses`; the technical probe remains available independently. If `.local/expense-app-deployment.json` is absent, the wizard asks for the public origin printed by Wrangler.

If the owner grant expires, run `node spikes/google-storage/authorize.mjs`, then prepare and deploy again. Preparation reuses the original folder, spreadsheet, and signing key. External Google apps in Testing issue Drive refresh tokens with a seven-day lifetime; complete the production OAuth configuration and renew the owner grant before regular use. [Google token lifetime](https://developers.google.com/identity/protocols/oauth2#expiration)

## Administrator choices

The spreadsheet has `Expenses`, `Objects`, and `Budgets` tabs. The last two contain `id`, `en`, `fr`, and `active`. Keep IDs stable and set `active` to `FALSE` to retire a choice. French labels are frozen into expense rows when submission begins. Existing records retain their original labels. Administrators correct expense rows directly in Sheets; the app exposes no correction operation.

Expense columns are `expense_id`, `submitter`, `amount`, `currency`, `receipt_photo_ids`, `expense_date`, `submitted_at`, `expense_year`, `expense_month`, `expense_day`, `object`, `budget_type`, and `reimbursement_required`. Purchase date determines the year, month, and day. Amounts use at most two decimal places; the currency defaults to EUR.

## Drafts and submission recovery

Drafts and compressed JPEG blobs live in IndexedDB under the verified Google subject. The last account and its translated choices are remembered so drafts can reopen offline; signing out removes that hint, while preserving that account's drafts. Local data is accessible to someone with access to the same browser profile and device. Drafts do not sync between devices.

Photos are resized to at most 2400 pixels on the longest edge, encoded at JPEG quality 0.86, and limited to 2 MB each. An image exceeding that size is reduced further. Preview the result to confirm legibility. Unsupported formats, including HEIC on browsers that cannot decode it, produce feedback. A member can select or capture up to ten photos and reorder or remove them before submission.

Submission allocates receipt IDs and signs immutable inputs, including the verified submitter, purchase date, translated labels, and submission timestamp. The browser persists this plan before uploading photos independently. Each protected request verifies the Google-derived session, reads current folder sharing, and checks that the spreadsheet is still owned by the association and inside its folder. The backend validates receipt bytes on upload and rechecks receipt ownership, folder, checksum, member, and submission linkage before committing the row.

The shared `packages/google-storage/commit.mjs` implementation writes a unique submission marker and row in one Sheets batch. A lost upload or commit acknowledgement can be retried with the same inputs. Pending inputs become read-only; failed attempts keep the draft and all photos. After acknowledgement, one IndexedDB transaction replaces the draft with a small photoless completion record. That record prevents a stale tab from resurrecting a submitted UUID. Transactional saves also prevent stale tabs from replacing an existing submission plan.

Application sessions are HttpOnly, SameSite=Strict, Secure on HTTPS, and valid for at most one hour, bounded by the Google credential expiry. A submission ticket describes inputs; it grants no access and must always be paired with an authenticated session and a fresh membership check. Tickets have no independent expiry so interrupted submissions can resume after reauthentication. Keep the private signing key stable: rotating it invalidates outstanding sessions and pending tickets. A planned key-rotation/recovery procedure remains future work.

The service worker caches application assets only. It never caches authenticated endpoints, Google credentials, or submitted expense lists. When changing shell assets, bump the cache version in `public/sw.js` in the same release.

## Verification and remaining checks

```sh
npm --prefix apps/expenses test
npm --prefix apps/expenses run test:runtime
WRANGLER_LOG_PATH=../../.local/expense-check.log npm --prefix apps/expenses run check
WRANGLER_LOG_PATH=../../.local/expense-dev.log npm --prefix apps/expenses run test:browser
node --test --test-isolation=none spikes/google-storage/*.test.mjs
```

Browser checks cover offline reload with photos, language/theme persistence, retry after a lost commit response, local cleanup only after acknowledgement, account isolation, stale tabs, storage failures, and an unavailable network while `navigator.onLine` remains true. Protocol tests cover ten photos, lost acknowledgements, concurrent row commits, changed inputs, receipt ownership/linkage, revocation, and cross-account session changes. Browser Google responses and protocol storage responses are fixtures.

The runtime regression executes the storage flow inside workerd with mocked outbound Google responses. It uses the real runtime `fetch`, which detects invocation errors that Node-based and browser endpoint fixtures cannot catch. It requires permission to start the local workerd process.

The synthetic probe's sampled sign-in and retry CPU measurements passed the Free limit, as recorded in [probe results](../../spikes/google-storage/RESULTS.md). This application's new request shapes still need hosted CPU measurements with representative compressed receipts, including ten-photo final commits. Existing-folder selection, mobile camera readability, mobile persistence/install behavior, and production OAuth setup also remain open. Do not treat passing local fixtures as completed hosted acceptance checks.
