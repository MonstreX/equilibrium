# ADR-0016: Version numbers

- Date: 2026-12-31
- Status: accepted (asked for by the user on 2026-12-31)

## Context
Versions 0.1.0 and 0.2.0 were numbered by habit. A number has to tell the user what to expect of an update, and the search for updates (ADR-0013) compares it.

## Decision
Versions are three numbers, `major.minor.patch`, after [Semantic Versioning](https://semver.org). The app has no programming interface for others, so what
counts is what its user notices:

| What a release brings | Number that grows | Example |
|---|---|---|
| Only corrections | patch | 0.2.0 → 0.2.1 |
| Something new, with or without corrections | minor, patch goes to 0 | 0.2.1 → 0.3.0 |
| The app is ready for everybody | major | 0.x → 1.0.0 |
| After 1.0.0: something the user relies on is gone or their saved data no longer fits | major, the others go to 0 | 1.4.2 → 2.0.0 |

- **Before 1.0.0** also a breaking change raises only the minor number. `whats-new.json` says it plainly.
- **1.0.0** comes when others have worked with the app for a while without serious trouble. The user decides on it.
- The numbers are no decimals: 0.10.0 comes after 0.9.0.
- **Only a release changes the number.** Commits and builds between two releases keep that of the last one. A number that was published is never used again and its files are
  never exchanged: a mistake in a release is corrected by the next patch.
- **One kind of release for everybody**: no beta versions, no additions such as `-beta.1`, no builds for single persons. The search for updates knows only three numbers.
- The format of the saved data (`STATE_FORMAT`) has a number of its own and does not follow the version.

## Steps of a release
1. The user has asked for this release and has seen its number and its description. Everything in it is tested, nothing known is left broken.
2. One commit, "Describe version X.Y.Z for its release": the number in `package.json` and `package-lock.json`, number, date and sentences in
   `resources/whats-new.json`, the state in `PROGRESS.md`.
3. All checks, then `npm run release` in Windows and on Linux.
4. The tag `vX.Y.Z` on this commit, and a release on GitHub with the packages of both systems, the installer for Windows (ADR-0017) and `whats-new.json`. It is no draft and no early release, or the app does not find it.

## Alternatives
- Numbers by date (2026.12): tell the age, but not whether an update only corrects or changes something.
- Beta versions: need a second way of updates and a comparison of their names, for a handful of users who can take the next patch.

## Consequences
- An installed copy that was built between two releases shows the number of the last release. Only the developer has such copies.
- The next release brings projects on servers, so it is 0.3.0.
