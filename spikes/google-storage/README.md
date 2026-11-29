# Google storage technical probe

This is a disposable integration probe, not the application or a production backend. It needs Node 24 or later and no npm dependencies. Synthetic data is kept in a separate, clearly named folder; no real expenses or existing spreadsheet rows are edited.

Run the local protocol tests:

```sh
node --test --test-isolation=none spikes/google-storage/*.test.mjs
```

These tests simulate Google responses. They establish membership filtering, pagination, revocation rechecks, fail-closed errors, owner credential handling, the row schema, and refusal to blindly retry an ambiguous append. They do not validate Google credentials, JWT signatures, live Drive sharing, offline browser storage, or Cloudflare limits.

## Live Google setup

Run the six-stage wizard in a terminal on the machine where you use your browser.

```sh
bash spikes/google-storage/setup.sh
```

Have the association owner's Google account and a second Gmail account available. The wizard guides you through Google Cloud, OAuth consent, and Cloudflare Free signup, then runs the synthetic expense and Viewer checks. It stores the project ID and account addresses in `.local/setup.env` and OAuth credentials in `.local/google-probe.json`. Both files are ignored by Git. Browser steps follow the [Google Cloud project guide](https://developers.google.com/workspace/guides/create-project), [OAuth setup guide](https://developers.google.com/workspace/guides/configure-oauth-consent), [client creation guide](https://developers.google.com/workspace/guides/create-credentials), and [Cloudflare signup guide](https://developers.cloudflare.com/fundamentals/account/create-account/).

Rerun the wizard after an interruption to reuse the saved Google project and client. If the synthetic expense was created successfully, the wizard reuses its folder for the sharing checks. An interrupted write needs inspection in Drive and Sheets before starting a new probe.

### Manual setup

Use a Google Cloud project with Drive and Sheets APIs enabled and a Web application OAuth client. Add `http://127.0.0.1:8765/oauth/callback` as an authorized redirect URI for this local probe. Authorize the association account with offline access and **only** `https://www.googleapis.com/auth/drive.file`. External OAuth apps in Testing issue short-lived refresh grants; production use needs the appropriate publishing configuration. Do not paste credentials into chat or commit them.

Put credentials in the ignored `.local/google-probe.json`, with directory permissions `0700` and file permissions `0600`:

```json
{
  "clientId": "YOUR_OAUTH_CLIENT_ID",
  "clientSecret": "YOUR_OAUTH_CLIENT_SECRET",
  "ownerEmail": "YOUR_ASSOCIATION_ACCOUNT@gmail.com",
  "testMemberEmail": "YOUR_TEST_MEMBER@gmail.com"
}
```

Run the local owner authorization helper on your own machine:

```sh
node spikes/google-storage/authorize.mjs
```

Open its URL in a browser on that machine, select the **association owner account**, and consent. The helper listens only on loopback for up to five minutes, checks OAuth state, and saves the refresh token into the ignored local configuration with restricted permissions. It does not print tokens. This flow is a development-only setup helper; the deployed application will need its own owner authorization and recovery flow. Do not run it as a public remote callback server.

An optional `parentFolderId` must identify a folder already explicitly granted to this OAuth application (for example through Google Picker). Knowing an existing folder ID alone does not grant `drive.file` access. Without it, the probe creates its dedicated folder in the owner's My Drive root; this does **not** validate selecting an existing folder.

```sh
node spikes/google-storage/probe.mjs create
```

The command refreshes authorization and verifies the association owner before creating a test folder, spreadsheet, synthetic PNG, and expense row. It reserves `.local/google-probe-state.json` before creating files and records artifact IDs as they become available. If a response is lost, inspect the owner's Drive and spreadsheet before moving the state file aside to start a new run.

The owner then shares **only the probe folder** with the test Gmail account as Viewer. Run:

```sh
node spikes/google-storage/probe.mjs check viewer
```

Confirm `PRESENT (reader)`. The API check requires a direct Viewer grant on the probe folder. Open the child Sheet and image as the member and verify read-only access. Remove the folder share and run `node spikes/google-storage/probe.mjs check absent`. Confirm `ABSENT` and that the member cannot reopen either child. End-to-end application admission is a separate validation step.

Probe data is not deleted automatically. After recording results, the owner may remove the clearly named probe folder manually.

## Live expense row retry check

After successful setup, run the retry probe to write one more synthetic expense in the same test spreadsheet and verify it appears exactly once.

```sh
node spikes/google-storage/retry-probe.mjs
```

The probe verifies the owner's account and the synthetic spreadsheet's identity. It saves the test input in `.local/google-retry-probe.json`, uses the existing synthetic receipt, and sends two simultaneous attempts. It deliberately discards the first successful write response and then retries. Reruns reuse the same input and confirm the existing row.

Each Sheets batch creates a project-visible marker with a unique metadata ID and appends the expense. Sheets applies the batch atomically. A retry reads the marker and checks the expense ID and payload digest before treating it as committed. Keep the submission inputs and markers intact across retries. [Sheets batch updates](https://developers.google.com/workspace/sheets/api/guides/batchupdate) · [Developer metadata](https://developers.google.com/workspace/sheets/api/guides/metadata)

## Live receipt upload retry check

```sh
node spikes/google-storage/photo-probe.mjs
```

The probe verifies the synthetic spreadsheet, reserves a Drive file ID, and saves the test inputs in `.local/google-photo-probe.json`. It discards the successful upload response and retries with that ID. Drive returns a conflict for the existing file. The probe verifies the file's folder, name, and checksum, then confirms one matching expense row references that photo. Reruns reuse both records. [Drive upload retries](https://developers.google.com/workspace/drive/api/guides/manage-uploads#use_a_pre-generated_id_to_upload_files)

## Remaining validation gates

- Google sign-in: valid Gmail account accepted only with current folder sharing; unsigned/expired/wrong-audience credentials rejected. Use a maintained JWT library in the eventual backend; `hasMembership` accepts **already verified** identity claims and does not validate tokens.
- Narrow access to an existing owner-selected folder and owner-token refresh after access-token expiry.
- Submission recovery: retain the same expense ID, photo IDs, and payload through draft recovery. Test multiple compressed receipts with production upload sizes.
- Cloudflare runtime: deploy the [authenticated Worker probe](../worker/README.md) and measure CPU and subrequests on Workers Free.
- PWA: test camera/gallery, compressed receipt readability, per-account IndexedDB drafts, reload/offline recovery, and deletion only after confirmed submission on target mobile browsers.

References: [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [permissions](https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/list), [Google token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [Sheets append](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append), [OAuth token expiry](https://developers.google.com/identity/protocols/oauth2), [Worker limits](https://developers.cloudflare.com/workers/platform/limits/).
