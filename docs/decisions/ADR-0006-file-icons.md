# ADR-0006: Icons of files from JetBrains and Material Icon Theme

- Date: 2026-12-26
- Status: accepted (the user asked for icons as in the IDEs of JetBrains, with several sets to choose from)

## Context
The lists of files have to show the type of a file as the IDEs of JetBrains do. The icons must work without a network and
may be passed on with the app.

## Decision
Only the pictures that are used lie in the project, no package is added:

| Folder | Source | Licence |
|---|---|---|
| `resources/icons/jetbrains` | `JetBrains/intellij-community`, commit `242947cf`, `platform/icons/src/expui/{fileTypes,nodes}` | Apache 2.0, named in every file: `resources/licenses/apache-2.0.txt`, `intellij-community-notice.txt` |
| `resources/icons/material` | npm `material-icon-theme` 5.41.0, `icons` | MIT: `resources/licenses/material-icon-theme.txt` |

The files are unchanged. Some files of JetBrains do not name a licence; they were left out. For these and for the languages
that its open part does not have (PHP, Go, Python, Rust and others) the app draws a square with letters, like the one of
JetBrains for TypeScript. It is not a picture of JetBrains.

JetBrains colours a folder by its mark in the project (sources, tests, excluded, resources). ADE has no such marks, so the
usual names decide (the user asked for it, 2026-12-27). JetBrains has an open folder only in grey: for the other kinds the
app gives that picture the colours of the closed one while it runs; the files stay unchanged.

`src/renderer/icons/types.ts` is the only table: extensions and names with their icon in both sets. The black and white set
is the one of JetBrains without its colours. As the kinds of folders differ there by colour alone, this set tells them
by form (`folders.ts`): sources are filled, tests have a tick, results of a build a broken outline, resources lines.

## Alternatives
- `@jetbrains/icons` from npm: an older style that does not fit the icons of today's IDEs.
- The whole Material Icon Theme with its own table: 1261 pictures, and the two sets would know different types.

## Consequences
- A new type is a line in the table and, if needed, a picture. A test finds a name without a picture and a picture that
  nobody uses.
- The licences have to go along with every copy of the app. `resources` is copied as a whole.
