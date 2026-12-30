# Changelog

## 0.5.0

Security runs. `start --security` holds every update that fixes no known advisory, and `plan` marks the ones that do with `fixes`. The new `alerts` command lists open Dependabot alerts for every recorded repository and says where alerts are turned off, so silence is no longer read as safety. A new guide, `references/security.md`, covers the whole flow: finding, judging, fixing, and closing advisories after the push.

Libraries loaded from a CDN by URL are now visible. They are in no lockfile, so neither `npm audit` nor Dependabot covers them. `plan` lists each one with the advisories of its version.

`assert` warns when installed files differ from the lockfile, because the checks then ran against the old code. Helpers that run in parallel wait for each other instead of failing on the lock.

Fixes: a folder in `exclude` is now also skipped when it lies inside a recorded repository. A changed `prepare` script is a `review` signal, not a `concern`, because npm never runs it for a published package. The guides explain how to reach an exact fixed version with npm and uv, how to read a WebAssembly blob, and how to review a Python wheel.

## 0.4.0

Advisories are now part of the record. `plan` reads the registry's advisory endpoint for every version in every lockfile and stores the result as a baseline. A target that has an advisory its installed version lacks is held instead of offered. `assert` fails when the run introduced an advisory, unless the package has a recorded outcome.

Vendored code is visible. `plan` lists every tracked `vendor/` directory: build output names the script that produces it, and hand-copied files are flagged as unchecked. `assert` fails when build output was left untouched after npm upgrades and nothing explains why, so a site cannot keep serving an old library after its package moved.

A repository whose only uncommitted files were recorded by an earlier run is planned instead of skipped, so a follow-up run works before anything is committed. Items an earlier run held or rolled back at the same target carry that decision and its reason.

The review guide explains where an advisory can be fixed: an override scoped to one parent, the parent's own next major, a build-time redirect when a package ships its own copy of a library, and a hold when the code comes from a CDN. The verification guide says to run one browser suite at a time and not to restart shared local services during checks or deploys.

## 0.3.0

`assert <repo>` compares the working tree with what the run recorded: every planned item has an outcome, every applied npm upgrade is the version in the lockfile, held and rolled-back packages did not move, no direct dependency went down without a reason, every npm project has `min-release-age`, and a passing check run comes after the last change. `finish` refuses while a changed repository has no passing assert, or closes the run as incomplete with a reason.

Fixes: targets come only from versions the registry still serves and never above the `latest` dist-tag, so an unpublished old version left in the registry's time map is no longer proposed. Discovery walks past a `.git` without commits instead of treating everything below it as one repository. Records must name one repository from settings, and an intent must list relative file paths. The run steps now add the `.npmrc` cooldown before any install, roll back to the state before the item instead of git HEAD, inspect packages moved by `npm audit fix`, and sync vendored artifacts and their copies.

## 0.2.0

Paths in `exclude` are now banned outright, not only skipped while walking. A plain path such as `~/old-laptop` or `/Volumes/Backup` bans that directory and everything below it, on a path boundary, and globs still work. Discovery never enters them and drops entries it had added under them; entries you wrote notes, commands, holds, or skip into are kept but ignored. `start` leaves them out of the scope and lists them as excluded, `plan` refuses them, and `status` shows the patterns and the ignored entries.

## 0.1.0

Keep every repository on this machine up to date safely. Discovers git repositories and their npm projects, Node.js versions, Dockerfiles, GitHub Actions, Python pins, and Xcode SwiftPM and CocoaPods dependencies; picks the newest release that is at least 7 days old and never lower than what is installed; reviews npm upgrades by diffing the published tarballs for install scripts, binaries, obfuscation, secret access, publisher and provenance changes, and license changes; migrates breaking changes; verifies with each repository's checks; pins Actions by commit SHA and Docker images by digest; and keeps settings, holds, notes, a write-ahead log, and per-repository logs in ~/dependencies.
