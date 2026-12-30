# Verification and rollback

## Which checks

Use `commands` from the repository's settings when present. Otherwise detect them:

- npm: the `scripts` that exist among `typecheck`, `check`, `lint`, `test:unit`, `test`, `build`, in that order. `npm test` that needs a browser (Playwright) is run when the browsers are installed locally; otherwise say it was not run.
- Prefer commands that do not reach production: skip `deploy`, `predeploy`, `postdeploy`, release, and publish scripts, and anything that calls remote APIs with real credentials.
- Repositories with reproducibility checks (vendored builds, generated files checked against hashes) run them too.
- Other ecosystems: `swift build`/`xcodebuild -scheme … build` when a scheme is obvious, `pytest` when configured, `docker build` for a changed Dockerfile when Docker is available.

Run one repository's browser suite at a time. Two suites in parallel compete for CPU and ports, and the timeouts that follow look like regressions. Suites that share one local server also share its rate limits: a 429 in the trace is your own load. A test that fails only in a loaded run is rerun alone before it is called a failure, and the record says so.

Do not restart shared local services (a proxy, a database, a tunnel) while checks or deploys are running; they fail with network errors that have nothing to do with the upgrade. Restart such services between repositories, and check they answer before going on.

Record every command with its result in `verified`. A check that cannot run (missing toolchain, needs credentials) is recorded with `ok: false` and the reason, not silently skipped.

## Compare before and after

Capture the "before" while the old version is still installed: the page, the output, the counts. It shows whether the application worked at all.

- Installed versions: every locked version that changed must be in the plan; anything else (a transitive downgrade, a surprise major) is investigated and explained.
  A transitive downgrade right after `.npmrc` gained `min-release-age` is usually the cooldown at work: the old lockfile held a release younger than the window, and npm moved it back to the newest compliant one. Check the publish dates (`npm view <pkg> time`) and say so in the notes; it is expected, not a regression. A downgrade you cannot explain this way is rolled back.
- Installed files: `npm ls` and the lockfile can say one version while `node_modules` holds another. `assert` warns about it. Run `npm ci --ignore-scripts` and repeat the checks, because they ran against the old code.
- Advisories: `assert` compares the lockfiles with the baseline the plan recorded and fails on anything new. Audit again yourself (`npm audit --json`) after an `npm audit fix` or an override, to see what it changed.
- Generated output: diff it when the repository commits build output or has snapshot tests. Vendored bundles are build output too: rebuild them and check the library versions inside (see "Vendored and copied code" in review.md).

## Rollback

Restore exactly the files listed in the intent to their state right before that item, reinstall from the lockfile (`npm ci --ignore-scripts`), rerun the failing check to confirm the repository is back to green, and record `rolledBack` with the error that caused it. Never reset or clean the whole repository.

Restoring from git (`git checkout -- <files>`) is right only when nothing else in the run touched those files yet. Several items share `package.json` and the lockfile, so restoring them from HEAD silently undoes every earlier item. Keep a copy of the intent's files before each change and restore that copy. `assert` reports an applied item the lockfile no longer has.

## Assert

After the last `verified` of a repository, run `deps.mjs assert <repo> --run ID`. It must pass before `finish`. A failing assert is a step to fix, not a note: reinstall the missing version, record the extra change, or roll back the item and record it.
