import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { GoogleProbe, isDirectGrant, memberPermission } from './google.mjs';

// Secrets stay in an ignored local file, never command-line arguments or output.
const configPath = new URL('../../.local/google-probe.json', import.meta.url);
const statePath = new URL('../../.local/google-probe-state.json', import.meta.url);
const [, , mode, expected] = process.argv;
if (!['create', 'check'].includes(mode) ||
    (expected && (mode !== 'check' || !['viewer', 'absent'].includes(expected)))) {
  console.error('Usage: node spikes/google-storage/probe.mjs create | check [viewer|absent]');
  process.exit(1);
}

async function save(state, flag = 'w') {
  await mkdir(new URL('../../.local/', import.meta.url), { recursive: true, mode: 0o700 });
  await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flag });
}

try {
  const rawConfig = await readFile(configPath, 'utf8');
  let config;
  try { config = JSON.parse(rawConfig); }
  catch { throw new Error('Local probe configuration is not valid JSON.'); }
  for (const key of ['clientId', 'clientSecret', 'refreshToken', 'ownerEmail']) {
    if (!config[key]) throw new Error(`Missing ${key} in .local/google-probe.json.`);
  }
  const google = new GoogleProbe(config);
  await google.refresh();
  await google.verifyOwner(config.ownerEmail);
  console.log('PASS: OAuth token refreshed and association owner verified.');
  if (mode === 'create') {
    // Reserve the run before any remote write, including concurrent starts.
    try {
      await save({ creationStarted: true }, 'wx');
    } catch (error) {
      if (error.code === 'EEXIST') {
        throw new Error('Probe state exists. Check the existing run before starting a new one.');
      }
      throw error;
    }
    const state = await google.createArtifacts(config.parentFolderId);
    await save(state);
    const photo = await google.uploadFixture(state.folderId);
    state.photoId = photo.id;
    await save(state);
    // Do not automatically retry this append after any failure.
    state.appendAttempted = true;
    await save(state);
    await google.appendFixture(state, photo.id);
    state.appendAcknowledged = true;
    await save(state);
    console.log('PASS: owner created a probe folder, spreadsheet, photo, and synthetic expense row.');
    console.log(`Probe folder: https://drive.google.com/drive/folders/${state.folderId}`);
    console.log('Next: share this probe folder with a test Gmail account as Viewer, then run check.');
  } else {
    const state = JSON.parse(await readFile(statePath, 'utf8'));
    if (!state.appendAcknowledged || !state.folderId) {
      throw new Error('The previous probe did not finish. Inspect its folder and spreadsheet before starting a new run.');
    }
    const permissions = await google.permissions(state.folderId);
    // Report counts only; permission lists contain members’ personal addresses.
    console.log(`PASS: owner can list folder permissions (${permissions.length} entries).`);
    if (!config.testMemberEmail) throw new Error('Set testMemberEmail in the local config to check its actual folder share.');
    if (!/^[^@\s]+@gmail\.com$/i.test(config.testMemberEmail)) throw new Error('The test member must use Gmail.');
    const permission = memberPermission(config.testMemberEmail, permissions);
    console.log(`Actual test-account folder share: ${permission ? `PRESENT (${permission.role})` : 'ABSENT'}.`);
    if (expected === 'viewer' && (permission?.role !== 'reader' || !isDirectGrant(permission))) {
      throw new Error('Google did not confirm a direct Viewer share. Check the account, role, and parent folder access.');
    }
    if (expected === 'absent' && permission) {
      throw new Error('The test account still has folder access. Check sharing in Drive.');
    }
    console.log('This checks the ACL only; Google sign-in, end-user access, revocation enforcement, and Worker CPU limits are not validated.');
  }
} catch (error) {
  if (error.artifacts) await save(error.artifacts);
  console.error(error.code === 'ENOENT' ? 'Local probe configuration or state is missing. See spikes/google-storage/README.md.' : error.message);
  process.exitCode = 1;
}
