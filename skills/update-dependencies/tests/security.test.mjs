/* Offline tests for security runs: libraries pinned in CDN URLs, GitHub alerts per repository, a
   plan that offers only security fixes, excluded folders inside a repository, installed files
   that differ from the lockfile, the lock that waits, and `prepare` as a review signal. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { cdnLibraries } from '../scripts/cdn.mjs';
import { repoAlerts, originRepo } from '../scripts/alerts.mjs';
import { repoFiles } from '../scripts/discover.mjs';
import { compareVersions } from '../scripts/inspect.mjs';
import { assertRepo } from '../scripts/assert.mjs';
import { openStore } from '../scripts/store.mjs';
import { main } from '../scripts/deps.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'deps-security-'));
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { stdio: 'ignore' });
const write = (dir, files) => { for (const [f, text] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), typeof text === 'string' ? text : JSON.stringify(text)); } };
const repo = (files) => { const dir = tmp(); git(dir, 'init', '-q'); write(dir, files); git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'init'); return dir; };

test('cdnLibraries: pinned, scoped, and run-time versions in code; not in docs or lockfiles', () => {
  const dir = repo({
    'web/a.ts': "const U = 'https://cdn.jsdelivr.net/npm/diagrams@11.12.1/dist/x.mjs';\nconst V = 'https://cdn.jsdelivr.net/npm/editor@' + VERSION + '/min';",
    'web/b.html': '<script src="https://unpkg.com/@scope/lib@2.0.0/x.js"></script><script src="https://cdnjs.cloudflare.com/ajax/libs/jquery/2.1.3/jquery.min.js"></script>',
    'README.md': 'https://unpkg.com/docs-only@1.0.0',
    'package-lock.json': '{"x":"https://unpkg.com/lock-only@1.0.0"}'
  });
  const found = cdnLibraries(dir);
  assert.deepEqual(found.map((l) => [l.name, l.version, l.files]), [
    ['@scope/lib', '2.0.0', ['web/b.html:1']], ['diagrams', '11.12.1', ['web/a.ts:1']], ['editor', null, ['web/a.ts:2']], ['jquery', '2.1.3', ['web/b.html:1']]
  ]);
  assert.deepEqual(cdnLibraries(dir, (f) => f !== 'web/b.html').map((l) => l.name), ['diagrams', 'editor']);
});

test('repoAlerts: open alerts, and disabled alerts are never reported as none', async () => {
  const alert = { number: 3, html_url: 'https://github.com/o/on/security/dependabot/3', dependency: { package: { ecosystem: 'npm', name: 'glob' }, manifest_path: 'package-lock.json', scope: 'development' }, security_advisory: { ghsa_id: 'GHSA-aaaa-bbbb-cccc', severity: 'medium', summary: 's' }, security_vulnerability: { vulnerable_version_range: '< 14.0.9', first_patched_version: { identifier: '14.0.9' } } };
  const fetcher = async (url) => (/repos\/o\/on\//.test(url) ? { ok: true, status: 200, headers: new Headers(), json: async () => [alert] }
    : { ok: false, status: 403, headers: new Headers(), json: async () => ({ message: /o\/off\//.test(url) ? 'Dependabot alerts are disabled for this repository.' : 'Resource not accessible' }) });
  const on = await repoAlerts({ repo: 'o/on', fetcher, token: 't' });
  assert.equal(on.state, 'on');
  assert.deepEqual(on.alerts, [{ number: 3, ecosystem: 'npm', name: 'glob', file: 'package-lock.json', scope: 'development', id: 'GHSA-aaaa-bbbb-cccc', severity: 'medium', summary: 's', range: '< 14.0.9', fixedIn: '14.0.9' }]);
  assert.deepEqual(await repoAlerts({ repo: 'o/off', fetcher, token: 't' }), { repo: 'o/off', state: 'disabled', alerts: null });
  const denied = await repoAlerts({ repo: 'o/denied', fetcher, token: 't' });
  assert.equal(denied.state, 'unknown'); assert.equal(denied.alerts, null); assert.match(denied.reason, /not accessible/);
  assert.equal((await repoAlerts({ repo: 'o/on', fetcher, token: null })).state, 'unknown');
});

test('repoAlerts: follows the next page', async () => {
  const page = (n) => [{ number: n, dependency: { package: {} }, security_advisory: {}, security_vulnerability: {} }];
  const fetcher = async (url) => (/after=2/.test(url) ? { ok: true, status: 200, headers: new Headers(), json: async () => page(2) }
    : { ok: true, status: 200, headers: new Headers({ link: '<https://api.github.com/repos/o/r/dependabot/alerts?after=2>; rel="next"' }), json: async () => page(1) });
  assert.deepEqual((await repoAlerts({ repo: 'o/r', fetcher, token: 't' })).alerts.map((a) => a.number), [1, 2]);
});

test('originRepo: owner and name from the origin remote, null without one', () => {
  const dir = repo({ a: 'x' });
  assert.equal(originRepo(dir), null);
  git(dir, 'remote', 'add', 'origin', 'git@github.com:owner/name.git');
  assert.equal(originRepo(dir), 'owner/name');
});

test('repoFiles: an excluded folder inside a repository is never listed', () => {
  const dir = repo({ 'package.json': '{}', 'banned/package.json': '{}', 'banned-not/package.json': '{}' });
  assert.deepEqual(repoFiles(dir, [join(dir, 'banned')]), ['banned-not/package.json', 'package.json']);
  assert.equal(repoFiles(dir).length, 3);
});

test('inspect: npm never runs prepare for a published package, so it is review; postinstall stays concern', () => {
  const at = (scripts) => ({ meta: { license: 'MIT', scripts }, files: new Map() });
  const run = (a, b) => compareVersions({ name: 'x', from: '1.0.0', to: '1.0.1', before: at(a), after: at(b) });
  const prepare = run({ prepare: 'tsc' }, { prepare: 'tsc -b' });
  assert.equal(prepare.verdict, 'review'); assert.equal(prepare.signals[0].code, 'prepare-script-changed');
  assert.equal(run({}, { postinstall: 'node x.js' }).verdict, 'concern');
});

test('assert: installed files that differ from the lockfile are a warning that names both versions', () => {
  const dir = repo({ '.gitignore': 'node_modules', '.npmrc': 'min-release-age=7\n', 'package.json': { dependencies: { tar: '^8.0.0' } }, 'package-lock.json': { packages: { '': {}, 'node_modules/tar': { version: '8.1.9' }, 'node_modules/absent': { version: '1.0.0', optional: true } } } });
  write(dir, { 'node_modules/tar/package.json': { version: '8.1.8' } });
  const record = { planned: [{ ecosystem: 'npm', project: '.', name: 'tar', from: '8.1.8', to: '8.1.9', kind: 'patch' }], applied: [{ name: 'tar', from: '8.1.8', to: '8.1.9' }], held: [], rolledBack: [], verified: [{ ok: true, at: '2' }], lastChangeAt: '1' };
  const r = assertRepo({ path: dir, record });
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, ['node_modules/tar: installed 8.1.8 but the lockfile has 8.1.9; checks ran against the old files, run npm ci --ignore-scripts and verify again']);
});

test('store: a second helper waits for the lock instead of failing at once', async () => {
  const dir = tmp(), store = openStore(dir);
  await store.update(async () => {});
  writeFileSync(join(dir, '.lock'), JSON.stringify({ pid: process.pid }));
  setTimeout(() => unlinkSync(join(dir, '.lock')), 150);
  assert.equal(await store.update(async () => 'done'), 'done');
  writeFileSync(join(dir, '.lock'), JSON.stringify({ pid: process.pid }));
  await assert.rejects(openStore(dir, { lockWaitMs: 60 }).update(async () => {}), /Another update run holds/);
  unlinkSync(join(dir, '.lock'));
});

test('start --security: the plan offers the fix and holds the ordinary update; a vulnerable CDN library is listed', async () => {
  const dir = repo({
    '.npmrc': 'min-release-age=7\n', 'package.json': { dependencies: { bad: '^1.0.0', fine: '^1.0.0' } },
    'package-lock.json': { packages: { '': {}, 'node_modules/bad': { version: '1.0.0' }, 'node_modules/fine': { version: '1.0.0' } } },
    'web/a.js': "import('https://cdn.jsdelivr.net/npm/diagrams@11.0.0/x.mjs')"
  });
  const storage = tmp(), preferences = join(tmp(), 'p.json');
  writeFileSync(join(storage, 'settings.json'), JSON.stringify({ repos: { web: { path: dir, ecosystems: ['npm'] } } }));
  const vuln = (n) => [{ id: 1, url: `https://github.com/advisories/GHSA-aaaa-bbbb-${n}`, severity: 'high', title: n, vulnerable_versions: '<1.1.0 || >=11.0.0 <12.0.0' }];
  const fetcher = async (url, init) => {
    if (/advisories\/bulk$/.test(url)) { const asked = JSON.parse(init.body); return { ok: true, status: 200, json: async () => Object.fromEntries(['bad', 'diagrams'].filter((n) => asked[n]).map((n) => [n, vuln(n === 'bad' ? 'cccc' : 'dddd')])) }; }
    const doc = { 'dist-tags': { latest: '1.1.0' }, versions: { '1.0.0': {}, '1.1.0': {} }, time: { '1.0.0': '2020-01-01T00:00:00Z', '1.1.0': '2020-02-01T00:00:00Z' } };
    return { ok: true, status: 200, json: async () => doc };
  };
  const run = (...argv) => main([...argv, '--storage', storage], { preferences, fetcher });
  const { runId } = await run('start', 'web', '--security');
  const plan = await run('plan', 'web', '--run', runId);
  assert.deepEqual(plan.items.map((i) => [i.name, i.fixes]), [['bad', ['GHSA-aaaa-bbbb-cccc']]]);
  assert.deepEqual(plan.held.map((i) => [i.name, i.hold.reason]), [['fine', 'security-only run: 1.1.0 fixes no known advisory']]);
  const cdn = plan.review.find((r) => r.ecosystem === 'cdn');
  assert.deepEqual([cdn.name, cdn.version, cdn.advisories.map((a) => a.id)], ['diagrams', '11.0.0', ['GHSA-aaaa-bbbb-dddd']]);
});
