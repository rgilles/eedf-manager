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

## Remaining validation

Authorization of an existing selected folder, multiple receipts at production sizes, mobile offline storage, and CPU headroom within Cloudflare Workers Free limits remain open. Production submission needs to retain the immutable submission inputs across device and backend retries, including when receipt uploads have already succeeded.
