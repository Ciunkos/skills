/* advisories.mjs: known advisories for the versions a lockfile installs, read from the npm
   registry's bulk advisory endpoint (the one `npm audit` uses). Read-only: one POST per
   lockfile, nothing is installed or executed. The plan records the result as a baseline and
   assert compares against it, so a run cannot finish having introduced an advisory. */
import { satisfies } from './semver.mjs';
import { registryUrl } from './registry.mjs';

const UA = 'update-dependencies-skill (read-only dependency review)';

/* name → every version of it in the lockfile, nested copies included. */
export const lockPackages = (lock) => {
  const out = {};
  for (const [key, entry] of Object.entries(lock?.packages || {})) {
    if (!key || !entry?.version || entry.link) continue;
    const name = entry.name || key.replace(/^.*node_modules\//, '');
    if (!(out[name] ||= []).includes(entry.version)) out[name].push(entry.version);
  }
  return out;
};

/* The GHSA id from the advisory URL; the registry's numeric id changes between mirrors. */
export const advisoryId = (a) => /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i.exec(a.url || '')?.[0] || String(a.id);

export const fetchAdvisories = async ({ packages, fetcher = fetch, base = registryUrl() }) => {
  if (!Object.keys(packages).length) return {};
  const url = `${base}/-/npm/v1/security/advisories/bulk`;
  const res = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': UA }, body: JSON.stringify(packages) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
};

/* [{ name, version, id, severity, title, range }] for the given name → versions map. */
export const auditPackages = async ({ packages, fetcher, base, ignore = [] }) => {
  const table = await fetchAdvisories({ packages, fetcher, base });
  const skip = new Set(ignore), found = [];
  for (const [name, list] of Object.entries(table || {})) for (const a of list || []) {
    const id = advisoryId(a);
    if (skip.has(id)) continue;
    for (const version of packages[name] || []) if (satisfies(version, a.vulnerable_versions || '*')) found.push({ name, version, id, severity: a.severity || 'unknown', title: a.title || '', range: a.vulnerable_versions || '*' });
  }
  return found.sort((x, y) => (x.name + x.id + x.version < y.name + y.id + y.version ? -1 : 1));
};

export const auditLock = ({ lock, fetcher, base, ignore }) => auditPackages({ packages: lockPackages(lock), fetcher, base, ignore });

/* Advisories in `current` that the baseline did not have for the same project and package. */
export const newAdvisories = (baseline = [], current = []) => {
  const had = new Set(baseline.map((a) => `${a.project}|${a.name}|${a.id}`));
  return current.filter((a) => !had.has(`${a.project}|${a.name}|${a.id}`));
};

/* Advisory ids the user chose to ignore, for this repository. */
export const ignoredIds = (ignoreAdvisories = {}, repo) => Object.entries(ignoreAdvisories).filter(([, v]) => !v?.repos || v.repos.includes(repo)).map(([id]) => id);
