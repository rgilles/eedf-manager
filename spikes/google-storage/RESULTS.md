# Technical validation status

Recorded on 2026-11-10 using Node v26.13.0.

Seven local protocol tests passed using `node --test --test-isolation=none spikes/google-storage/google.test.mjs`:

- Direct Viewer membership and rejection of inherited, removed, expired, public, metadata-only, and non-Gmail access.
- Owner identity verification with a refreshed token.
- PNG chunk checksums and image data in the uploaded synthetic receipt.
- Paginated permission lookup with a fresh check after revocation.
- Fail-closed permission lookup when Google denies access.
- Owner token-refresh credential handling without credentials in failure messages.
- Correct synthetic row shape and no automatic retry when an append response is lost.

The authorization helper and live runner passed Node syntax checks. The runner reports missing local configuration without making Google requests. Google responses in the protocol tests are simulated; these are not live integration results.

The setup wizard passed Bash syntax checking. Local fixture checks verified OAuth JSON import with mode `0600`, preservation of the refresh token when saving the test email, and rejection of incomplete probe state. Simulated Google responses confirmed that the Viewer check requires a Viewer share and the removal check fails while the test account still has access.

The probe CLI was also checked with simulated Google responses. Concurrent creates produced one synthetic expense. A lost folder creation response prevented a second create, a token from the wrong owner prevented all writes, and inherited Viewer access failed the direct share check.

No live Google or Cloudflare validation has occurred. Association-owner OAuth configuration and authorization are required next. End-to-end member sign-in, selected-folder authorization, inherited Viewer access, owner-token refresh, reliable submission recovery, mobile offline storage, and actual Worker free-plan compliance remain open.

In particular, refusing a blind append retry is not a solution for submission recovery. Production submission still needs a tested coordination and reconciliation strategy for simultaneous requests and lost acknowledgements.
