/* Offline tests for the guards added after a multi-repository run: advisory ranges and the bulk
   audit, vendored output detection, a plan that tolerates the run's own uncommitted files, and
   assert failing on new advisories and on vendored output left stale. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { satisfies } from '../scripts/semver.mjs';
import { lockPackages, auditLock, newAdvisories, advisoryId } from '../scripts/advisories.mjs';
import { findVendored } from '../scripts/vendored.mjs';
import { foreignChanges } from '../scripts/discover.mjs';
import { assertRepo } from '../scripts/assert.mjs';
import { applyEvent, createState } from '../scripts/store.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'deps-guards-'));
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { stdio: 'ignore' });
const lock = (versions) => ({ packages: { '': {}, ...Object.fromEntries(Object.entries(versions).map(([n, v]) => [n.includes('node_modules/') ? n : `node_modules/${n}`, { version: v }])) } });
const bulk = (table) => async (url, init) => {
  assert.match(url, /\/-\/npm\/v1\/security\/advisories\/bulk$/);
  const asked = JSON.parse(init.body);
  return { ok: true, json: async () => Object.fromEntries(Object.keys(asked).filter((n) => table[n]).map((n) => [n, table[n]])) };
};
const CSS_WHAT = { id: 1, url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc', title: 'selector overflow', severity: 'moderate', vulnerable_versions: '>=2.0.0 <8.1.0' };

test('satisfies: the comparator ranges advisories use', () => {
  assert.equal(satisfies('6.2.2', '>=2.0.0 <8.1.0'), true);
  assert.equal(satisfies('8.1.0', '>=2.0.0 <8.1.0'), false);
  assert.equal(satisfies('3.4.17', '<=3.4.18'), true);
  assert.equal(satisfies('9.0.1', '<8.0.2 || >=9.0.0 <9.0.2'), true);
  assert.equal(satisfies('8.5.0', '<8.0.2 || >=9.0.0 <9.0.2'), false);
  assert.equal(satisfies('1.0.0', '*'), true);
  assert.equal(satisfies('1.0.0', '= 1.0.0'), true);
  assert.equal(satisfies('not-a-version', '<2.0.0'), false);
});

test('lockPackages: every installed version of a name, nested copies included', () => {
  const l = lock({ pako: '3.0.3', 'node_modules/utif2/node_modules/pako': '1.0.11', '@scope/a': '1.0.0' });
  assert.deepEqual(lockPackages(l), { pako: ['3.0.3', '1.0.11'], '@scope/a': ['1.0.0'] });
});

test('auditLock: matches installed versions against ranges and honors ignoreAdvisories', async () => {
  const l = lock({ 'css-what': '6.2.2', other: '1.0.0' });
  const found = await auditLock({ lock: l, fetcher: bulk({ 'css-what': [CSS_WHAT] }) });
  assert.deepEqual(found.map((a) => [a.name, a.version, a.id, a.severity]), [['css-what', '6.2.2', 'GHSA-aaaa-bbbb-cccc', 'moderate']]);
  assert.deepEqual(await auditLock({ lock: lock({ 'css-what': '8.1.0' }), fetcher: bulk({ 'css-what': [CSS_WHAT] }) }), []);
  assert.deepEqual(await auditLock({ lock: l, fetcher: bulk({ 'css-what': [CSS_WHAT] }), ignore: ['GHSA-aaaa-bbbb-cccc'] }), []);
  assert.equal(advisoryId({ id: 77, url: 'https://example.com/x' }), '77');
});

test('newAdvisories: only advisories the baseline did not have', () => {
  const base = [{ project: '.', name: 'a', id: 'GHSA-1' }];
  const now = [{ project: '.', name: 'a', id: 'GHSA-1' }, { project: '.', name: 'minimatch', id: 'GHSA-2' }];
  assert.deepEqual(newAdvisories(base, now).map((a) => a.id), ['GHSA-2']);
});

test('findVendored: built output names its builder, hand-copied files have none', () => {
  const files = ['package.json', 'scripts/vendor.mjs', 'tools/editor/vendor/monaco.js', 'tools/editor/vendor/chunk-1.js', 'public/a/vendor/sheetjs/xlsx.mjs', 'node_modules/x/vendor/y.js', 'src/vendor-list.mjs'];
  const built = findVendored(files, { scripts: { vendor: 'node scripts/vendor.mjs', test: 'node --test' } });
  assert.deepEqual(built.map((v) => [v.dir, v.files]), [['public/a/vendor', 1], ['tools/editor/vendor', 2]]);
  assert.deepEqual(built[0].builders, ['npm run vendor', 'scripts/vendor.mjs']);
  assert.deepEqual(findVendored(files.filter((f) => f !== 'scripts/vendor.mjs'), {})[0].builders, []);
});

test('foreignChanges: files an earlier run recorded are the run\'s own', () => {
  const dirty = [' M package.json', ' M package-lock.json', '?? src/www/vendor/1.2.3/sdk.js', ' M src/footer.mjs', 'R  old.mjs -> new.mjs'];
  assert.deepEqual(foreignChanges(dirty, ['package.json', 'package-lock.json', 'src/www/vendor']), ['src/footer.mjs', 'new.mjs']);
  assert.deepEqual(foreignChanges(dirty.slice(0, 3), ['package.json', 'package-lock.json', 'src/www/vendor']), []);
  assert.deepEqual(foreignChanges(['?? src/www/vendor/'], ['src/www/vendor/1.2.3/sdk.js']), [], 'git reports an untracked directory once');
});

test('store: an applied record keeps the intent files, a plan keeps vendored output and the advisory baseline', () => {
  let s = createState();
  const ev = (type, data, seq) => { s = applyEvent(s, { seq, type, data, at: `2026-12-21T10:00:0${seq}Z` }); };
  ev('start', { id: 'r1', scope: ['web'] }, 1);
  ev('plan', { runId: 'r1', repo: 'web', items: [], vendored: [{ dir: 'vendor', builders: ['npm run vendor'] }], advisories: [{ project: '.', name: 'a', id: 'GHSA-1' }] }, 2);
  ev('intent', { runId: 'r1', id: 'i1', repo: 'web', name: 'a', from: '1.0.0', to: '1.1.0', files: ['package.json'] }, 3);
  ev('applied', { runId: 'r1', intentId: 'i1' }, 4);
  const r = s.runs[0].repos.web;
  assert.deepEqual(r.applied[0].files, ['package.json']);
  assert.deepEqual(r.vendored, [{ dir: 'vendor', builders: ['npm run vendor'] }]);
  assert.deepEqual(r.advisories, [{ project: '.', name: 'a', id: 'GHSA-1' }]);
});

/* A committed npm project with a vendored bundle. */
const project = () => {
  const dir = tmp();
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { a: '^1.0.0' }, scripts: { vendor: 'node scripts/vendor.mjs' } }));
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(lock({ a: '1.0.0' })));
  writeFileSync(join(dir, '.npmrc'), 'min-release-age=7\n');
  mkdirSync(join(dir, 'vendor'));
  writeFileSync(join(dir, 'vendor/a.js'), '/* a 1.0.0 */\n');
  execFileSync('git', ['init', '-q', dir]);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'init');
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(lock({ a: '1.1.0' })));
  return dir;
};
const record = (over) => ({
  planned: [{ ecosystem: 'npm', project: '.', name: 'a', from: '1.0.0', to: '1.1.0', kind: 'minor' }],
  applied: [{ name: 'a', from: '1.0.0', to: '1.1.0' }], held: [], rolledBack: [],
  verified: [{ ok: true, at: '2026-12-21T12:00:00Z', checks: [] }], lastChangeAt: '2026-12-21T11:00:00Z', ...over
});
const VENDORED = [{ dir: 'vendor', files: 1, builders: ['npm run vendor'] }];

test('assert: vendored output left untouched after an npm upgrade is an error until rebuilt or explained', () => {
  const dir = project();
  const stale = assertRepo({ path: dir, record: record({ vendored: VENDORED }) });
  assert.equal(stale.ok, false);
  assert.match(stale.errors.join('\n'), /vendor: built output .*npm run vendor/);
  writeFileSync(join(dir, 'vendor/a.js'), '/* a 1.1.0 */\n');
  assert.equal(assertRepo({ path: dir, record: record({ vendored: VENDORED }) }).ok, true, 'rebuilt: the files changed');
  git(dir, 'checkout', '--', 'vendor/a.js');
  const explained = record({ vendored: VENDORED, held: [{ name: 'vendor (rebuilt, unchanged)', from: 'built', to: 'built', reason: 'a is not bundled' }] });
  assert.equal(assertRepo({ path: dir, record: explained }).ok, true, 'an outcome that names the directory settles it');
  assert.equal(assertRepo({ path: dir, record: record({ vendored: [{ dir: 'vendor', files: 1, builders: [] }] }) }).ok, true, 'hand-copied files are not the run\'s to rebuild');
});

test('assert: an advisory the plan did not have is an error unless its package has an outcome', () => {
  const dir = project();
  const fresh = { project: '.', name: 'minimatch', version: '10.2.2', id: 'GHSA-2', severity: 'high', title: 'ReDoS' };
  const old = { project: '.', name: 'tar', version: '7.5.24', id: 'GHSA-1', severity: 'high', title: 'old' };
  const bad = assertRepo({ path: dir, record: record({ advisories: [old] }), advisories: { current: [old, fresh] } });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join('\n'), /new advisory GHSA-2 in minimatch@10\.2\.2/);
  assert.doesNotMatch(bad.errors.join('\n'), /GHSA-1/);
  const held = record({ advisories: [old], held: [{ name: 'minimatch', from: '10.2.2', to: '11.0.12', reason: 'no fix in range' }] });
  assert.equal(assertRepo({ path: dir, record: held, advisories: { current: [old, fresh] } }).ok, true);
  const offline = assertRepo({ path: dir, record: record({ advisories: [old] }), advisories: { error: 'HTTP 503' } });
  assert.equal(offline.ok, true);
  assert.match(offline.warnings.join('\n'), /could not audit/);
});

test('plan and assert end to end: own changes are tolerated, a vulnerable target is held, vendored output is listed, a new advisory blocks assert', async () => {
  const { main } = await import('../scripts/deps.mjs');
  const NOW = Date.now(), ago = (d) => new Date(NOW - d * 86_400_000).toISOString();
  const storage = tmp(), prefs = join(tmp(), 'prefs.json');
  const repo = tmp();
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ dependencies: { a: '^1.0.0', b: '^1.0.0' }, scripts: { vendor: 'node scripts/vendor.mjs' } }));
  writeFileSync(join(repo, 'package-lock.json'), JSON.stringify(lock({ a: '1.0.0', b: '1.0.0' })));
  writeFileSync(join(repo, '.npmrc'), 'min-release-age=7\n');
  mkdirSync(join(repo, 'vendor')); writeFileSync(join(repo, 'vendor/a.js'), '/* a */\n');
  execFileSync('git', ['init', '-q', repo]); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'init');
  writeFileSync(join(storage, 'settings.json'), JSON.stringify({ roots: [], exclude: [], repos: { web: { path: repo, ecosystems: ['npm'] } } }));
  const doc = (name, versions) => ({ name, 'dist-tags': { latest: versions.at(-1) }, versions: Object.fromEntries(versions.map((v) => [v, {}])), time: Object.fromEntries(versions.map((v) => [v, ago(30)])) });
  let advisories = { b: [{ id: 5, url: 'https://github.com/advisories/GHSA-bbbb-bbbb-bbbb', title: 'bad release', severity: 'high', vulnerable_versions: '>=1.1.0 <1.2.0' }] };
  const fetcher = async (url, init) => {
    if (url.endsWith('/advisories/bulk')) { const asked = JSON.parse(init.body); return { ok: true, json: async () => Object.fromEntries(Object.keys(asked).filter((n) => advisories[n]).map((n) => [n, advisories[n]])) }; }
    const name = decodeURIComponent(url.split('/').pop());
    return { ok: true, json: async () => doc(name, name === 'a' ? ['1.0.0', '1.1.0'] : ['1.0.0', '1.1.0']) };
  };
  const run = (args, input) => {
    const file = join(tmp(), 'in.json');
    if (input) writeFileSync(file, JSON.stringify(input));
    return main([...args, '--storage', storage, ...(input ? ['--input', file] : [])], { preferences: prefs, fetcher });
  };

  const first = await run(['start']);
  const plan = await run(['plan', 'web', '--run', first.runId]);
  assert.deepEqual(plan.items.map((i) => i.name), ['a'], 'b 1.1.0 has an advisory that 1.0.0 lacks');
  assert.match(plan.held.find((h) => h.name === 'b').hold.reason, /GHSA-bbbb-bbbb-bbbb \(high\)/);
  assert.deepEqual(plan.review.filter((r) => r.ecosystem === 'vendored').map((r) => [r.name, r.builders]), [['vendor', ['npm run vendor']]]);
  assert.deepEqual(plan.advisories, []);

  const { intentId } = await run(['intent', '--run', first.runId], { repo: 'web', name: 'a', from: '1.0.0', to: '1.1.0', files: ['package.json', 'package-lock.json'] });
  writeFileSync(join(repo, 'package-lock.json'), JSON.stringify(lock({ a: '1.1.0', b: '1.0.0', minimatch: '10.2.2' })));
  await run(['applied', '--run', first.runId], { intentId });
  await run(['verified', '--run', first.runId], { repo: 'web', ok: true, checks: [] });
  advisories = { ...advisories, minimatch: [{ id: 9, url: 'https://github.com/advisories/GHSA-cccc-cccc-cccc', title: 'ReDoS', severity: 'high', vulnerable_versions: '<11.0.0' }] };
  const failed = await run(['assert', 'web', '--run', first.runId]);
  assert.match(failed.errors.join('\n'), /new advisory GHSA-cccc-cccc-cccc in minimatch@10\.2\.2/);
  assert.match(failed.errors.join('\n'), /vendor: built output was not rebuilt/);
  await run(['held', '--run', first.runId], { repo: 'web', name: 'minimatch', from: '10.2.2', to: '11.0.0', reason: 'never called' });
  await run(['held', '--run', first.runId], { repo: 'web', name: 'vendor (rebuilt, unchanged)', from: 'built', to: 'built', reason: 'a is not bundled' });
  assert.equal((await run(['assert', 'web', '--run', first.runId])).ok, true);
  await run(['finish', '--run', first.runId], { summary: 'done' });

  /* The lockfile is still uncommitted: the next plan sees the run's own file and carries on. */
  const second = await run(['start']);
  const again = await run(['plan', 'web', '--run', second.runId]);
  assert.equal(again.skipped, undefined);
  assert.equal(again.ownChanges, 1);
  assert.equal(again.held.find((h) => h.name === 'b').previously.outcome, 'held', 'the earlier decision travels with the item');
  writeFileSync(join(repo, 'README.md'), 'someone else\n');
  const third = await run(['plan', 'web', '--run', second.runId]);
  assert.equal(third.skipped, true);
  assert.deepEqual(third.dirty, ['README.md']);
});
