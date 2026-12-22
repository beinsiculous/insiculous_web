// The reservation branch is separate from the source checkout and from Cloudflare rollbacks.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addReservations, formatVersions, MANIFEST, parseVersions } from './bundle-versions.mjs';

const RESERVATION_REF = 'refs/heads/bundle-reservations';
const MAX_ATTEMPTS = 4;
const GIT_TIMEOUT_MILLISECONDS = 120_000;

function gitEnvironment(remote, token) {
  const environment = { ...process.env };
  delete environment.BUNDLE_RESERVATION_TOKEN;
  for (const name of [
    'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE',
  ]) delete environment[name];

  if (token) {
    const repository = process.env.GITHUB_REPOSITORY;
    const expected = `https://github.com/${repository}`;
    if (!repository || (remote !== expected && remote !== `${expected}.git`)) {
      throw new Error('The reservation token can only be used with this GitHub repository.');
    }
    for (const name of Object.keys(environment)) {
      if (name.startsWith('GIT_TRACE') || name === 'GIT_CURL_VERBOSE') delete environment[name];
    }
    environment.GIT_CONFIG_COUNT = '1';
    environment.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader';
    environment.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
    environment.GIT_TERMINAL_PROMPT = '0';
  }

  return environment;
}

function inTemporaryRepository(remote, token, work) {
  const env = gitEnvironment(remote, token);
  const directory = mkdtempSync(join(tmpdir(), 'bundle-reservations-'));
  function git(args, input, checked = true) {
    const result = spawnSync('git', args, {
      cwd: directory, env, input, encoding: 'utf8', timeout: GIT_TIMEOUT_MILLISECONDS,
    });
    if (result.error?.code === 'ETIMEDOUT') {
      throw new Error(`Git ${args[0]} timed out while accessing the bundle reservation branch. Retry the command.`);
    }
    if (result.error) throw result.error;
    if (checked && result.status !== 0) {
      throw new Error(`Git ${args[0]} failed: ${result.stderr.trim()}`);
    }
    return result;
  }

  try {
    git(['init', '--bare', '--quiet']);
    return work(git);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function fetchReservations(git, remote) {
  const result = git(['fetch', '--quiet', '--no-tags', '--depth=1', remote, RESERVATION_REF], undefined, false);
  if (result.status !== 0) {
    throw new Error(`Could not fetch ${RESERVATION_REF}. The shared branch must be seeded before use. ${result.stderr.trim()}`);
  }
  const head = git(['rev-parse', 'FETCH_HEAD']).stdout.trim();
  const versions = parseVersions(git(['show', `${head}:${MANIFEST}`]).stdout);
  return { head, versions };
}

export function readReservations(remote) {
  return inTemporaryRepository(remote, undefined, (git) => fetchReservations(git, remote).versions);
}

export function reserveBundles(remote, bundles, { token, source } = {}) {
  return inTemporaryRepository(remote, token, (git) => {
    let baseline = fetchReservations(git, remote);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const extended = addReservations(baseline.versions, bundles);
      const added = extended.size - baseline.versions.size;
      if (added === 0) return 0;

      const blob = git(['hash-object', '-w', '--stdin'], formatVersions(extended)).stdout.trim();
      const tree = git(['mktree'], `100644 blob ${blob}\t${MANIFEST}\n`).stdout.trim();
      const commit = git([
        '-c', 'user.name=Insiculous bundle releases',
        '-c', 'user.email=bundle-releases@users.noreply.github.com',
        'commit-tree', tree, '-p', baseline.head,
        '-m', source ? `Reserve bundles for ${source}` : 'Reserve bundles',
      ]).stdout.trim();
      const result = git(['push', '--quiet', remote, `${commit}:${RESERVATION_REF}`], undefined, false);
      if (result.status === 0) return added;

      // Rebuild the union from the winning commit instead of rebasing JSON edits.
      const latest = fetchReservations(git, remote);
      if (latest.head === baseline.head) {
        throw new Error(`Could not advance the bundle reservation branch: ${result.stderr.trim()}`);
      }
      baseline = latest;
    }
    throw new Error('The bundle reservation branch kept changing. Retry the deployment.');
  });
}
