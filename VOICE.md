# Voice and copy rules

How Jaffre's text is checked so it doesn't read as AI-written. Most of it is
drafted with Claude; players notice the tells (em dashes, "X, never Y",
"seamless", "au cœur de") within a sentence. The house voice itself (en and
fr-QC with tutoiement, short, table talk) is in CLAUDE.md; this file is the
lint.

## What the lint reads

`npm run lint:copy` runs [Vale](https://vale.sh) over every reader string and
reports file, line and key. CI runs it in `ci.yml` and fails on any error or
warning. It reads, under `apps/web/src`, `apps/server/src` and `packages/*/src`:

- every `{ en: …, fr: … }` table: the colocated `T` tables, the help cards'
  titles and captions, the coach;
- every `lang === 'fr' ? … : …` ternary.

Not read: JSX text written straight into the help tree (`helpContent.tsx`
bodies), bare strings in server messages and the dev scene viewer. Those were
cleaned by hand on 2026-12-06; keep them to the same rules.

## Setup

- **Vale 3.28.1** (same as CI): `winget install --id errata-ai.Vale --version
3.28.1 --exact`, then `winget pin add --id errata-ai.Vale --version 3.28.1`.
  Or point `VALE_BIN` at a Vale binary.
- The script uses the repo's own `typescript` for parsing.
- `node scripts/copy-lint.mjs --only coach,LoginSheet` checks some files;
  `--json` for tooling. Suggestions print but never fail.
- `scripts/copy-lint.mjs` and `.vale/styles` come from marc-portal and are
  shared by Marc's apps: change only `DIRS`, `SKIP` and `VERBATIM` at the top
  of the script. « unlock » is allowed here (skins unlock, literally).

## The rules in one table

| Rule               | Level           | Example                                | Instead                                                        |
| ------------------ | --------------- | -------------------------------------- | -------------------------------------------------------------- |
| `Portal.Dash`      | error           | `Code expiré — demande-en un nouveau.` | `Code expiré : demande-en un nouveau.` Ranges like `0–7` pass. |
| `AiTells.NeverTag` | warning         | `a bonus, never a penalty`             | `a bonus, not a penalty`                                       |
| `PortalEN.*`       | error / warning | `seamless`, `when it comes to`         | Say the plain thing                                            |
| `PortalFR.Tics`    | warning         | `au cœur de`, `sans effort`            | Dis la chose simplement                                        |
| `PortalFR.OQLF`    | warning         | `checklist`, `bug`, `meeting`          | `liste`, `bogue`, `réunion`                                    |

## Conventions

- **No em dashes** in anything a player reads, server messages and share
  previews included. A label and its value take a colon (`Away: bot playing`);
  an aside takes parentheses; a score takes an en dash (`3 – 2`). A lone `—`
  standing for "no value" in a table cell or a missing name stays.
- French puts a plain space before `:`; `?` and `!` take none, as in the existing text.
- **Every English revision gets a French one** that follows the same rules.

## Status

- 2026-12-06: every reader string passes with 0 errors and 0 warnings; the CI
  gate is on.
