# Repository Guidelines

## Project structure

- `bin/zprove.js` is the executable entry point.
- `src/` contains the CLI, emitter launcher, TAP parser, scheduler, terminal formatter, state writer, and archive writer.
- `test/` contains Vitest tests and portable compatibility fixtures.
- `docs/zprove.md` is the shipped manual.

## Build and test

- Use `pnpm install --frozen-lockfile` to restore dependencies.
- Run `pnpm test` for the complete suite or `pnpm exec vitest run test/parser.test.js` for a focused check.
- The package runs directly as ESM. Use `npm pack --dry-run` to inspect its contents.
- Run the child-process and state tests on Linux and Windows when changing launch or locking behavior.

## Changes

Keep command behavior covered through the `zprove` entry point. Preserve version 1 history compatibility and test display changes against the reference fixtures. Write concise, imperative commit subjects and record the test commands and outcomes in pull requests.
