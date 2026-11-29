import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const accountId = '0fb9e5cf4ab6edd436239e87e6dbbea2';
const scriptName = 'eedf-expense-probe';
const minutes = Number(process.argv[2] || 15);

try {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw new Error('Use a time window between 1 and 1440 minutes.');
  }
  const directory = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const auth = await readFile(join(directory, '.wrangler/config/default.toml'), 'utf8');
  const token = auth.match(/^oauth_token\s*=\s*"([^\"]+)"/m)?.[1];
  if (!token) throw new Error('Run the Worker login command before reading metrics.');
  const end = new Date();
  const start = new Date(end.getTime() - minutes * 60_000);
  const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      query: `query WorkerMetrics($accountTag: string, $start: string, $end: string, $scriptName: string) {
        viewer { accounts(filter: {accountTag: $accountTag}) {
          workersInvocationsAdaptive(limit: 1000, filter: {
            scriptName: $scriptName, datetime_geq: $start, datetime_leq: $end
          }) {
            sum { subrequests requests errors }
            quantiles { cpuTimeP50 cpuTimeP99 }
            dimensions { datetime status }
          }
        } }
      }`,
      variables: { accountTag: accountId, start: start.toISOString(), end: end.toISOString(), scriptName },
    }),
  });
  const body = await response.json();
  if (!response.ok || body.errors?.length || !body.data?.viewer?.accounts?.length) {
    console.error('Analytics HTTP status:', response.status);
    console.error('Analytics error codes:', (body.errors || []).map(error => error.extensions?.code || 'unavailable'));
    throw new Error('Cloudflare analytics could not be read. Check the Worker login and analytics access.');
  }
  const groups = body.data.viewer.accounts.flatMap(account => account.workersInvocationsAdaptive);
  const invocations = groups.filter(group => group.sum.requests > 0);
  const report = {
    from: start.toISOString(), to: end.toISOString(), scriptName,
    selection: 'All Worker invocations, including page loads, Google sign-in, and expense submissions',
    cpuLimitMs: 10,
    samples: invocations.map(group => ({
      time: group.dimensions.datetime, outcome: group.dimensions.status,
      requests: group.sum.requests, errors: group.sum.errors, subrequests: group.sum.subrequests,
      cpuP50Ms: group.quantiles.cpuTimeP50 / 1000, cpuP99Ms: group.quantiles.cpuTimeP99 / 1000,
    })).sort((first, second) => first.time.localeCompare(second.time)),
  };
  await writeFile(new URL('../../.local/worker-cpu-metrics.json', import.meta.url), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  if (!report.samples.length) {
    console.log('No Worker metrics yet. Sign in, run the five submission checks, and retry after metrics arrive.');
    process.exitCode = 2;
  } else {
    const largest = Math.max(...report.samples.map(sample => sample.cpuP99Ms));
    console.log(`Largest observed CPU p99 sample: ${largest.toFixed(3)} ms.`);
    if (largest > report.cpuLimitMs || report.samples.some(sample => sample.errors > 0)) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.code === 'ENOENT' ? 'Wrangler login is unavailable in this workspace.' : 'Could not complete the Worker CPU check. ' + (error.cause?.code || error.message));
  process.exitCode = 1;
}
