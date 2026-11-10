# Technical validation status

## Live Google validation

On 2026-11-11 the association owner reported completing the setup wizard, including the Viewer grant and removal checks. The saved probe state records a Drive folder, spreadsheet, photo, and acknowledged expense row.

The live retry probe refreshed the owner authorization and verified the association account. It made two concurrent submissions to the synthetic spreadsheet, discarded the response from the successful write, and retried. Reading the sheet confirmed exactly one row matching the entire saved expense. The test reused the original synthetic receipt.

## Local checks

Eleven protocol tests passed using `node --test --test-isolation=none spikes/google-storage/*.test.mjs`:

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

The authorization helper and live runner passed Node syntax checks. The runner reports missing local configuration without making Google requests. Google responses in the protocol tests are simulated; these are not live integration results.

The setup wizard passed Bash syntax checking. Local fixture checks verified OAuth JSON import with mode `0600`, preservation of the refresh token when saving the test email, and rejection of incomplete probe state. Simulated Google responses confirmed that the Viewer check requires a Viewer share and the removal check fails while the test account still has access.

The probe CLI was also checked with simulated Google responses. Concurrent creates produced one synthetic expense. A lost folder creation response prevented a second create, a token from the wrong owner prevented all writes, and inherited Viewer access failed the direct share check.

## Remaining validation

End-to-end member sign-in, authorization of an existing selected folder, retry-safe photo uploads, mobile offline storage, and operation within Cloudflare Workers Free limits remain open. Production submission needs to retain the immutable submission inputs across device and backend retries, including when receipt uploads have already succeeded.
