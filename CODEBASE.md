# Codebase

The `zprove` package runs directly from JavaScript modules. The executable delegates to `src/cli.js`, which resolves options, reads history, and selects emitters. The scheduler applies rules and concurrency limits. The runner feeds each emitter's bytes to the parser and optional archive spool, and sends parser events to the terminal formatter.

- `src/process.js` launches programs and replays saved TAP. Its merge helper gives the emitter a shared stdout/stderr pipe and reports status separately.
- `src/tap-parser.js` incrementally decodes and interprets TAP and tracks assertions, plans and nested progress.
- `src/display.js` uses Chalk for interactive colors and serializes progress rows, diagnostics and the summary.
- `src/state.js` maintains the version 1 YAML state file and takes an OS lock on a persistent guard during saves.
- `src/archive.js` writes raw TAP and run metadata to a directory or tar archive.
