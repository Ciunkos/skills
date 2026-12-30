/* alerts.mjs: open Dependabot alerts of a repository, read from the GitHub API. GitHub scans what
   is pushed, not the working tree, and often lists an advisory before npm audit knows it. A
   repository with alerts turned off answers with an error, which must never read as "no alerts".
   Read-only; needs a token that may read alerts: GH_TOKEN=$(gh auth token). */
import { execFileSync } from 'node:child_process';
import { repoOf } from './github.mjs';

/* "owner/name" of the origin remote, or null. */
export const originRepo = (dir) => {
  try { return repoOf(execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); }
  catch { return null; }
};

const shape = (a) => ({
  number: a.number, ecosystem: a.dependency?.package?.ecosystem, name: a.dependency?.package?.name, file: a.dependency?.manifest_path, scope: a.dependency?.scope,
  id: a.security_advisory?.ghsa_id, severity: a.security_advisory?.severity, summary: a.security_advisory?.summary,
  range: a.security_vulnerability?.vulnerable_version_range, fixedIn: a.security_vulnerability?.first_patched_version?.identifier || null
});

/* { repo, state: 'on' | 'disabled' | 'unknown', alerts, reason? }; alerts is null unless state is 'on'. */
export const repoAlerts = async ({ repo, fetcher = fetch, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN }) => {
  if (!token) return { repo, state: 'unknown', alerts: null, reason: 'no token: set GH_TOKEN=$(gh auth token)' };
  const alerts = [];
  let url = `https://api.github.com/repos/${repo}/dependabot/alerts?state=open&per_page=100`;
  while (url) {
    const res = await fetcher(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'update-dependencies-skill', authorization: `Bearer ${token}` } });
    if (!res.ok) {
      const message = (await res.json().catch(() => ({}))).message || `HTTP ${res.status}`;
      return /alerts are disabled/i.test(message) ? { repo, state: 'disabled', alerts: null } : { repo, state: 'unknown', alerts: null, reason: message };
    }
    alerts.push(...(await res.json()).map(shape));
    url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') || '')?.[1] || null;
  }
  return { repo, state: 'on', alerts };
};
