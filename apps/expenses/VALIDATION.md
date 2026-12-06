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
