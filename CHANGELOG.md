# Changelog

## Unreleased

- Capture per-emitter stderr with `-l` or `--logdir`, retaining eight numbered backups.

## 0.2.0

- Match the forked `prove` width, status alignment, spinner frames, and timing colors.
- Group redirected TAP by test and align the built-in formatters, display flags, and parse-error summaries with `prove`.
- Export `HARNESS_VERSION` and `TAP_VERSION` to emitters alongside the existing harness variables.

## 0.1.1

`--help` and `-h` display plain-text usage and options. Removed `--man` and `-H`.

## 0.1.0

Initial release of the zprove CLI for running external TAP emitters, replaying saved TAP, and reporting test progress in the terminal. Includes scheduling rules, saved run history, and TAP archives.
