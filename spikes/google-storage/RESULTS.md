# Technical validation status

## Live Google validation

On 2026-11-11 the association owner reported completing the setup wizard, including the Viewer grant and removal checks. The saved probe state records a Drive folder, spreadsheet, photo, and acknowledged expense row.

The live retry probe refreshed the owner authorization and verified the association account. It made two concurrent submissions to the synthetic spreadsheet, discarded the response from the successful write, and retried. Reading the sheet confirmed exactly one row matching the entire saved expense. The test reused the original synthetic receipt.

The live photo probe reserved a Drive ID, discarded the successful upload response, and retried with that ID. Drive returned a conflict. The probe verified the existing file's SHA-256 checksum and found exactly one matching photo and one expense row linking to it.

## Local checks

Fourteen protocol tests passed using `node --test --test-isolation=none spikes/google-storage/*.test.mjs`:

- Direct Viewer membership and rejection of inherited, removed, expired, public, metadata-only, and non-Gmail access.
- Owner identity verification with a refreshed token.
- PNG chunk checksums and image data in the uploaded synthetic receipt.
- Paginated permission lookup with a fresh check after revocation.
- Fail-closed permission lookup when Google denies access.
- Owner token-refresh credential handling without credentials in failure messages.
- Correct synthetic row shape and no automatic retry when an append response is lost.
- Concurrent submission and lost acknowledgement recovery with one row.
- Different expense IDs that map to the same metadata ID.
- Rejection of changed data for an already submitted expense ID.
- Retry after a failed write with no committed marker.
- Recovery of an uploaded photo by reserved Drive ID and verification of its checksum.
- Rejection of mismatched photo contents and retry after an upload that did not create a file.

The authorization helper and live runner passed Node syntax checks. The runner reports missing local configuration without making Google requests. Google responses in the protocol tests are simulated; these are not live integration results.

The setup wizard passed Bash syntax checking. Local fixture checks verified OAuth JSON import with mode `0600`, preservation of the refresh token when saving the test email, and rejection of incomplete probe state. Simulated Google responses confirmed that the Viewer check requires a Viewer share and the removal check fails while the test account still has access.

The probe CLI was also checked with simulated Google responses. Concurrent creates produced one synthetic expense. A lost folder creation response prevented a second create, a token from the wrong owner prevented all writes, and inherited Viewer access failed the direct share check.

The Worker probe passed two local tests covering signed Google identity claims, Viewer submission, retry, and revocation with simulated endpoints. Wrangler bundled the probe successfully. The local `workerd` runtime served the sign-in page and returned `401` for an unauthenticated submission. Live Google preparation reserved its synthetic photo ID and verified the spreadsheet.

## Hosted Worker

Wrangler deployed version `a2abff51-2ae5-4e41-ba11-bf94703f1972` on 2026-11-11. Once HTTPS became available, the hosted sign-in page returned `200` and a submission without a Google credential returned `401`. Browser sign-in, submission as Viewer, revocation, and hosted CPU measurements are pending. [Deployed probe](https://eedf-expense-probe.eedf-expense-worker-probe.workers.dev)

On 2026-11-29 the owner reported a `502` when submitting after Google sign-in. A live check of the prepared Worker's owner grant returned HTTP `400` with `invalid_grant`. This is consistent with the seven-day token lifetime of the Google Testing configuration. The Worker now reports an owner-reconnection requirement with HTTP `503`. The signed-in page hides the completed Google sign-in control and enables submission when a credential arrives.

The Worker regression test reproduced the original generic `502` and passed with the specific reconnection response. The Chromium test covers the sign-in display, enabled submit button, submission, and reconnection message using fixture Google credentials. All fourteen storage tests and both Worker tests passed. Wrangler deployed the fixes as version `df4ca213-4809-4498-8211-e4074fc7b1c7`.

The owner renewed authorization on 2026-11-29. Preparation verified the renewed grant and synthetic spreadsheet, and Wrangler deployed the updated secret as version `62c6dfcd-a0ad-4c73-a6ef-ae9f81db67eb`. Live checks confirmed owner token refresh and identity, a direct Viewer share for the designated test account, a successful page load, and HTTP `401` for an unauthenticated submission.

The owner then reported a successful authenticated submission with eight Google API requests. A second submission reported `already uploaded` and `already committed` with ten Google API requests. An independent read of Drive and Sheets confirmed exactly one receipt and one matching expense row for that submission.

After removing the test account's Viewer share, the owner submitted again from the same signed-in browser session. The Worker reported that the account needs a direct Viewer share. An independent permissions query confirmed the account's share was removed. The synthetic spreadsheet and folder still contained exactly one matching expense row and receipt. Hosted sign-in, submission, retry, and access removal have passed for this fixture.

The Cloudflare GraphQL analytics API returned successful invocation samples with CPU times of 8.417 ms for a nine-subrequest invocation and 5.009 ms for a ten-subrequest invocation. The extra subrequest on a first invocation is consistent with fetching Google's signing keys. A later eleven-subrequest invocation used 10.288 ms with no runtime error. These samples establish hosted execution, but the latter is slightly above the Workers Free nominal 10 ms CPU limit, so CPU headroom remains open. The observability REST endpoint denied this login with HTTP `403`; GraphQL analytics succeeded. [Workers analytics](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

## CPU investigation

The metrics command reproduced the recorded 10.288 ms sample with `npm --prefix spikes/worker run metrics -- 120`, returning status `1` for the sample above 10 ms. A local `workerd` CPU profile exercised two hundred fixture submissions in each comparison. With one spreadsheet row, local elapsed time was 4 ms for the first request, with a warm median and p95 of 1 ms. With five hundred fixture rows, the first request took 5 ms, with a warm median of 1 ms and p95 of 2 ms. These elapsed measurements include local asynchronous work. They do not establish hosted CPU compliance. The local tail records reported zero CPU time, so the investigation used the CPU profiler and local elapsed comparisons instead.

The local profiles show work in signature verification, request handling, JSON processing, and retry reconciliation. They do not establish a single cause for the hosted outlier. The five-attempt control was deployed as version `9e4b2981-be82-4cd3-9060-a54f1b238116` to collect a larger hosted sample. Its browser test verifies five sequential attempts and stopping on the first failed authorization. The designated account's Viewer share must be restored before that sample can be collected.

The owner restored access and completed five attempts, each reporting ten Google API requests. Cloudflare returned four individual invocation samples for that window. The first used 11.220 ms with eleven subrequests. The remaining returned samples used 7.040, 6.003, and 7.065 ms with ten subrequests each. All returned outcomes were successful. The additional subrequest and higher CPU on the first sample are consistent with cold signing-key retrieval, while later samples still include repeated diagnostic reads.

The submission path was then reduced from eight to five Google calls for a new expense and from ten to seven for a retry. Owner identity and tab ID are verified during preparation. Each submission still verifies its Google credential, refreshes owner authorization, checks current direct Viewer access, and checks the fixed spreadsheet's ownership and folder. Receipt checksum recovery and atomic row deduplication are preserved. The full stored-result read moved to the read-only verification command, which passed against the existing hosted fixture.

The request-count regression failed before the reduction and passed afterward. Tests also reject writes to an unowned or moved probe file. All fourteen storage tests, both Worker tests, the Chromium regression, and the bundle check passed. The reduction was deployed as version `7188efa4-7ee3-469a-9783-cf3006ea53b9` for the following hosted comparison.

The owner completed five retries on that version, each reporting seven Google API requests, for a total of thirty-five. Independent stored-result verification still found exactly one receipt and one matching expense row. Cloudflare returned five successful samples: the first used 13.426 ms with eight subrequests, followed by 6.091, 6.193, 6.220, and 6.723 ms with seven subrequests each. Reducing diagnostic reads did not resolve the first-request CPU overage.

The next comparison separates Google credential verification from storage processing through a short-lived signed application session. Google verification runs at sign-in; submissions verify the session with HMAC and still read current Drive permissions on every attempt. The session lasts at most one hour and never outlives the Google credential. This tests whether separating those workloads reduces CPU per invocation; both sign-in and submission must fit the Free limit.

All three session-aware Worker tests passed, including invalid, expired, oversized, tampered, wrong-origin, and wrong-audience sessions; session expiry bounded by Google expiry; cookie attributes; reload persistence; and rejection after Viewer revocation. The browser regression first reproduced the inability to recover after both session and challenge cookies expire. Reloading on an authentication failure obtains a fresh challenge, and the regression now checks successful sign-in and submission afterward.

Standards review found no actionable correctness or security issues and identified an outdated metrics-filter description, which was corrected. Spec review identified the expired-challenge recovery failure above, which was fixed. All seventeen protocol tests, the Chromium regression, and the bundle check passed. Wrangler deployed the session flow as version `274bbe7e-5007-4d60-b797-5add7526c371`. The hosted page returned `200` with a secure HttpOnly challenge cookie; an unauthenticated submission returned `401`. Independent Google verification confirmed the owner, spreadsheet and tab, one receipt with the expected checksum, and one matching expense row.

On 2026-11-29 the owner reloaded, signed in, and completed all five checks on the session version. Each retry reported seven Google requests, for a total of thirty-five. `npm run metrics -- 5` in `spikes/worker` returned status `0` for a window containing only the new deployment. Google sign-in at 17:19:01 UTC used 5.944 ms and one subrequest, consistent with fetching Google's signing keys. The five submissions at 17:19:03–17:19:17 UTC used 7.781, 5.662, 5.461, 5.833, and 4.459 ms, each with seven subrequests. All outcomes were successful with zero runtime errors. Page-load and unauthenticated-check samples were also below 10 ms. The earlier thirty-minute query returned status `1` because it also contained the previous version's 13.426 ms sample; it was not a failure of the session version.

Independent Google verification after these retries again found exactly one matching receipt, its expected checksum, and one complete expense row. Separating Google verification from storage processing brought every observed invocation in this comparison below the Workers Free 10 ms CPU limit. This supports the session approach for the synthetic fixture; it does not establish a guaranteed upper bound across cold isolates, regions, larger files, or production workloads. Numeric observations are retained in ignored `.local/worker-cpu-session.json`.

## Remaining validation

The synthetic session flow passed its sampled hosted CPU check. Authorization of an existing selected folder, multiple receipts at production sizes, mobile offline storage, and CPU headroom for production workloads remain open. Production submission needs to retain the immutable submission inputs across device and backend retries, including when receipt uploads have already succeeded.
