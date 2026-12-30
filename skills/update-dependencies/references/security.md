# Security runs

Use this flow when the user asks to fix vulnerabilities or Dependabot alerts, or asks whether anything is vulnerable. The goal is zero open advisories with the smallest change, and an honest list of what was not checked.

## 1. Find out what is open

No single source is complete. Use all of these:

| Source | Sees | Misses |
|---|---|---|
| `GH_TOKEN=$(gh auth token) deps.mjs alerts [repo...]` | what GitHub scanned in the pushed default branch, often hours before `npm audit` | unpushed work, repositories without a GitHub remote, ignored lockfiles, CDN URLs |
| `advisories` in `plan` (the npm registry) | every npm lockfile in the working tree | advisories published in the last hours, other ecosystems |
| `cdn` entries under `review` in `plan` | libraries pinned in a CDN URL, which no lockfile and no audit covers | versions built at run time (`version` is null) |
| OSV (`https://api.osv.dev/v1/query`) | PyPI, Go, crates and more, by name and version | nothing to install, so ask for the versions that are really used |

- `disabled` in the `alerts` output means nobody is looking. It is not a clean result. Offer to enable alerts, name the repositories, and wait for a yes: `gh api -X PUT repos/<owner>/<name>/vulnerability-alerts`.
- `unknown` means the token cannot see the repository. Report it as not checked.
- For Go, list the modules in the build with `go list -m all`. `go.sum` also holds versions that are never compiled. Check the Go toolchain version too: the standard library has its own advisories.
- Look for lockfiles git ignores. They are installed on this machine even though GitHub never sees them.
- When an advisory is hours old, one alert is a sample. Check every lockfile for that package and range, not only the repository that raised it: `gh api "/advisories?ecosystem=npm&published=>=<date>&per_page=100" --paginate`.

## 2. Say what each one means

An open alert and an exploitable hole are different things. For each advisory state:

- where the code runs: production, a build, a dev server, a test tool, nowhere;
- how you know. Search for the import and read the file that uses it. A package name suggests a role; only the code proves it. A build plugin may be used by the dev server alone;
- whether the vulnerable option or call is used.

Fix production first. Then fix the rest anyway when the fix is cheap: an alert list that is never empty stops being read.

## 3. Choose the smallest real fix

`deps.mjs start [repo...] --security` holds every planned update that fixes no known advisory. Planned items that do carry `fixes`. In order of preference:

1. An in-range update of the package.
2. An override scoped to the parent, or the parent's next major. See "Advisories" in [review.md](review.md).
3. **Remove the package.** When there is no fixed release and the repository uses a small part of it, a few lines of its own code end the problem for good. Compare the output before and after byte for byte.
4. **Bring it home.** A library loaded from a CDN, or one that ships its own copy of a vulnerable library, is built from npm into the repository's own output, with the import redirected to the patched package. Then the lockfile, the audit and Dependabot see it. Tighten the Content Security Policy afterwards: the CDN host may no longer be needed.
5. Hold, with the reason and what would change it.

A major is worth taking when the old line gets no more fixes. Migrate it as [migrations.md](migrations.md) says.

## 4. Fixes younger than the age window

The window protects against a release nobody has looked at yet. A known hole can matter more:

- Skip the window only to leave a vulnerable version, only for the packages the fix needs, and only after reading the diff. Record the publish date and the reason in `applied`.
- For a low severity in a local tool, waiting a few days is the better choice. Record `held` with the date it leaves the window.
- npm: `npm update <name>` under `min-release-age` can stop one release short of the fix. Check the installed version against `fixedIn`. See "Reaching an exact fixed version" in [detectors/npm.md](detectors/npm.md).
- uv: see the dated exception in [detectors/python.md](detectors/python.md).

## 5. Close the loop

1. Test the seam: run the code that uses the package, before and after, and compare. Capture "before" first. If the application is already broken, that is a separate finding, not a regression.
2. Commit only your own paths when the repository has other uncommitted work: `git commit -- <paths>`. Committing, pushing and deploying need the user's request.
3. An alert closes only after the fix is on the default branch. Run `alerts` again after the push. The push triggers a new scan, which can open alerts published since the last one. Repeat until the list is empty.
4. A deploy is needed only when the fixed code runs in production. After it, check the live site, not only the exit code: which files it loads, from which hosts, with no console errors.
5. When several repositories copy one shared artifact, deploy the host first, then the copies. Keep the previous version online until every copy has moved.

## 6. Report

For each repository: what was open, where that code ran, what fixed it, and whether it is pushed and live. Then list what was not checked: excluded paths, folders outside git, archived repositories, `unknown` ones, and versions built at run time. "Nothing found" is only true for what was looked at.
