# AGENTS.md

Guidance for AI coding agents and contributors. `CLAUDE.md` imports this file, and `.github/copilot-instructions.md` adds the review checklist.

## Language

- All deliverables are written in **English**: commit messages, PR/Issue titles and bodies, review comments, code comments and docstrings, and documentation (`README.md`, `sessions/README.md`, `AGENTS.md`, etc.).
- Exceptions (keep as is): quotations, technical identifiers, generated files, and external source text.
- Runtime messages (logs, errors) are English.
- Do not rewrite Git history to change the language of past commits.

## Overview

`web-session-tracer` connects to an already running Chrome over the Chrome DevTools Protocol (via `puppeteer-core`) and records user operations: click / keydown / input / submit, DOM mutations, network traffic, and DOM snapshots. Each operation is written to its own directory under `sessions/`. It is a CLI tool that runs against a live Chrome.

## Commands

```bash
pnpm install   # install dependencies (other package managers are rejected by preinstall)
pnpm build     # compile TypeScript to dist/ (tsc)
pnpm start     # run the compiled tracer (node dist/main.js); run pnpm build first
pnpm dev       # watch mode with tsx (runs the TypeScript directly; development only)
pnpm test      # tsc, then vitest run --coverage
pnpm lint      # prettier --check src test + eslint + tsc (tests via tsconfig.test.json)
pnpm fix       # prettier --write src test, then eslint --fix
```

`tsc` compiles `src/` to `dist/` (`pnpm build`); `pnpm start` and the Docker image run the compiled `dist/main.js` with `node`, and `pnpm dev` runs the TypeScript directly with `tsx` for development only. Node.js is pinned in `.node-version` (CI reads it) and pnpm in `package.json`.

## Structure

```
src/main.ts                    entry point: connects to Chrome, handles SIGINT/SIGTERM
src/config.ts                  reads all runtime config from environment variables
src/types.ts                   shared event/record types
src/storage.ts                 SessionStorage: writes the session directory and allocates event IDs
src/injected-script.ts         browser-side script, returned as a string
src/tracer/session-manager.ts  one run = one session; attaches a PageTracer per tab
src/tracer/page-tracer.ts      per-page recording
src/tracer/network-tracker.ts  collects network events over CDP
src/tracer/mutation-level.ts   classifies DOM change importance (levels 1 to 3)
src/tracer/pending-tasks.ts    tracks in-flight writes so shutdown can drain them
sessions/README.md             schema of the recorded session files
test/                          Vitest tests; shared Puppeteer fakes in test/fakes.ts
vitest.config.mts              test setup and coverage floor
```

Key facts to preserve when editing:

- `injected-script.ts` returns a **string** of browser-side JavaScript. It is not run in Node and not type-checked by `tsc`, so `var` and plain functions there are intentional. It removes the handlers and observer of a previous injection (`window.__wstHandlers` / `window.__wstObserver`) so repeated injections do not stack listeners.
- Event IDs are allocated centrally by `SessionStorage.nextEventId()` because multiple tabs share one storage; do not generate IDs per page.
- CDP `Network.*` event `timestamp` values are `MonotonicTime` (a monotonic clock), not Unix time. `NetworkTracker` converts them with the `wallTime - timestamp` offset taken from `requestWillBeSent`; never use `new Date(timestamp * 1000)`.
- Operation directories are named `ev<6-digit>-<frameType>-<type>` (e.g. `ev000001-main-navigation`). `event.json` and `snapshot.json` are pretty-printed JSON; `mutations.jsonl` and `network.jsonl` are append-only JSONL.

## Conventions

- TypeScript `strict` with `noUnusedLocals`, `noUnusedParameters` and `noImplicitReturns`. Imports of `src/` modules use the `#/` form without a file extension, e.g. `import { getConfig } from '#/config'`: `package.json` `imports` maps `#/*` to `./dist/*.js` (used by node at runtime; the CommonJS output resolves the extensionless specifier through the `.js` suffix in the mapping) and `tsconfig.json` `paths` maps `#/*` to `./src/*` (used by tsc, tsx and ESLint). No runtime path resolver such as tsconfig-paths is used, relative imports of `src/` modules are not used, and the old `@/*` alias is gone. Do not add `.js` extensions to TypeScript import statements.
- Formatting is owned by Prettier (`.prettierrc.yml`: no semicolons, single quotes, `es5` trailing commas, 80 columns); run `pnpm fix` instead of hand-formatting. ESLint uses `@book000/eslint-config`; silence a rule only with a scoped `// eslint-disable-next-line <rule>` plus a reason, as `unicorn/no-process-exit` in `main.ts` does.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/); branches follow [Conventional Branch](https://conventional-branch.github.io) short form (`feat/...`, `fix/...`).
- Do not commit to Renovate PRs.

## Security

- **Password masking must be preserved.** In `injected-script.ts`, the `value` and `key` of `type="password"` fields are replaced with `***` before the event leaves the browser. Any change to event capture must keep this intact; otherwise recorded sessions leak credentials in plain text. Known defect: for a password field inside a shadow root, typed keys are not masked, and if the shadow host exposes a `value` property, the plain password is recorded as the input value (both recorded as `it.fails` tests in `test/injected-script.test.ts`).
- Recorded sessions can contain sensitive page and network data. Never commit anything under `sessions/` except `sessions/README.md` (`.gitignore` excludes `sessions/session-*/`).
- Never commit secrets.

## Verification

Run `pnpm lint` and `pnpm test` before committing. CI (Node CI) runs lint, test and build and gates PRs.

Tests live in `test/` and use no real browser or external network. `vitest.config.mts` aliases `#/` to `src/`, except that the smoke test (`test/smoke.test.ts`) runs the built `dist/main.js`. The coverage floor is set in the `vitest.config.mts` thresholds.

As a complementary manual check, start Chrome with `--remote-debugging-port=9222`, run `pnpm build` and then `pnpm start`, operate the browser, and inspect `sessions/session-*/ops/`.

## Documentation update rules

- Env var changes in `src/config.ts`: update the table in `README.md` and the `ENV` lines in `Dockerfile`.
- Changes to the on-disk session format (`src/storage.ts`, `src/types.ts`): update `sessions/README.md`, whose schema is consumed by downstream and AI readers.
- Command or architecture changes: update this file, `README.md` and the `Dockerfile`.
