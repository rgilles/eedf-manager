# First PWA slice validation

## Local results

- Nine application protocol tests passed. They cover ten photos, lost upload and commit acknowledgements, row deduplication, receipt ownership and linkage, validation, Google signatures and challenges, membership revocation, cross-account changes, durable plan persistence, and concurrent submission without browser locks.
- All fourteen existing Google-storage protocol tests and all three Worker-probe tests passed after extracting the shared atomic row commit.
- Five Chromium workflows passed: offline reload with photos and preferences; lost commit acknowledgement followed by retry and local cleanup; account isolation; stale-tab protection; network failure while the browser reports online; failed local persistence; and a mobile French/dark layout with image compression. Several assertions belong to the same workflow.
- Wrangler compiled the application and its static assets for the pinned runtime. The compatibility date is `2026-11-17`, supported by the installed `workerd` version.
- The owner setup wizard passed `bash -n`. ShellCheck is unavailable in this environment.
- A local startup check initially returned `503` because dotenv preserved escaped quotes inside the JSON configuration. Preparation now writes single-quoted JSON, escaping embedded apostrophes as JSON Unicode escapes. Restarting the local Worker loaded the private configuration and returned `200` from the sign-in challenge endpoint. No credentials were printed.

Google and storage responses in these automated checks are fixtures. Browser checks use a local Worker for the real application shell, service worker, IndexedDB, photo processing, and UI. They do not authenticate a real Google account.

## Review corrections

Standards and spec reviews identified stale-tab replacement of immutable submission plans, possible attribution to an account signed in through another tab, and inaccessible cached drafts when a network fails without changing `navigator.onLine`. Transactional IndexedDB saves now preserve the canonical pending snapshot; completion records prevent stale UUID resurrection; server preparation binds the draft subject to the verified session; and network failures restore the remembered workspace without granting submission access. Regression checks passed for these triggers. The submission module also uses the canonical snapshot returned by persistence when browser locks are unavailable.

## Live preparation and remaining work

On 2026-11-29, preparation verified the association owner, created a dedicated application folder and spreadsheet, initialized `Expenses`, `Objects`, and `Budgets`, and saved private configuration. Public identifiers and the signing key remain stable across preparation runs. Credentials and private setup state are ignored by Git.

On 2026-12-06, a preparation check returned `owner_reconnect_required` before modifying the existing application artifacts. The owner then renewed authorization. Preparation verified the owner and reused the saved folder, spreadsheet, and signing key. Live reads confirmed three active objects, three active budgets, and zero expense rows. The designated test account did not yet have a direct Viewer share on the application folder.

Wrangler deployed version `f5fe4738-eae6-4b30-b10f-b9b38eb4b663` to [the expense application](https://eedf-expenses.eedf-expense-worker-probe.workers.dev) on 2026-12-06. The public page, JavaScript entry, service worker, manifest, and both PNG icons returned `200`. The sign-in challenge returned `200` with an HttpOnly, SameSite=Strict, Secure cookie; unauthenticated context returned `401` and a cross-origin submission returned `403`. No Google credential was exposed by these checks. Public deployment identifiers are saved in ignored `.local/expense-app-deployment.json` for the setup wizard.

Finish the wizard's Viewer sharing and authorized-origin steps, then test a real Google sign-in and receipt submission. Authenticated hosted application behavior remains unverified. Measure the new application's cold and repeated requests with representative receipt sizes, including ten-photo commits. Mobile camera legibility, device storage persistence, installation behavior, existing-folder selection, and production OAuth configuration remain open. The earlier synthetic probe's passing CPU sample does not complete these application checks.

## Signed-in workspace failure and fix

On 2026-12-06, the owner reported a generic submission-failure message immediately after Google sign-in during wizard stage 3. A read-only replay of `GET /api/context` using a sixty-second diagnostic application session reproduced HTTP `502` with `storage_unavailable`. The equivalent Google reads succeeded in Node. Cloudflare metrics showed the replay used zero subrequests and 0.744 ms CPU, indicating a failure before any Google call rather than a CPU-limit failure. The direct Viewer grant was now present.

A local workerd regression reproduced HTTP `502` with `Illegal invocation: function called with incorrect this reference`. The default GoogleStorage fetcher stored the native `fetch` on the instance and called it as an instance method. Workers enforces the native function's receiver; Node and injected endpoint fixtures had allowed that call. A default arrow wrapper now calls the runtime's global `fetch` directly. This follows the documented [Worker invocation constraints](https://developers.cloudflare.com/workers/observability/errors/#illegal-invocation-errors).

The new runtime regression failed before that fix and passed afterward, exercising owner refresh, membership, spreadsheet ownership, choices, and expense listing with mocked outbound responses. All nine application protocol tests and the Worker bundle check also passed. The Miniflare dependency is pinned to the same version already installed by Wrangler; no additional runtime dependencies were introduced.

Wrangler deployed the fix as version `a2b645c8-e371-495b-a7df-73cf3ec106af`. The original hosted read-only replay then returned `200` with object choices, and `GET /api/expenses` returned `200` with zero rows. The diagnostic session was generated from the existing private application key, expired after sixty seconds, and was never printed or persisted. These replays made no expense or receipt writes and do not replace the owner's real Google browser sign-in and submission checks. No temporary production logging was added.
