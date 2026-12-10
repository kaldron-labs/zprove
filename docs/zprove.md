# zprove

Run executables and scripts that emit TAP, or replay TAP from saved files.

    zprove [options] [emitters] [:: arguments]

Discover `t/*.t` when no inputs or history selectors are supplied.
Use `-h` or `--help` to display usage and options.

## Running tests

- `-j, --jobs N` sets the maximum number of concurrent emitters.
- `-e, --exec COMMAND` chooses an interpreter and optional arguments. An empty command requests direct execution.
- `-l, --logdir DIR` captures each emitter's stderr in `DIR/<program>.log`, using the selected program or script's basename. Relative directories are resolved from the invocation directory. Each launch keeps up to eight numbered backups, from `.log.1` through `.log.8`. Without this option, diagnostics go to zprove's stderr, regardless of `Z_LOGDIR`. Saved TAP replay creates no log. This option cannot be combined with `--merge`.
- `-m, --merge` feeds stdout and stderr into the same TAP stream in write order.
- `--ignore-exit` uses the TAP verdict even when the emitter exits unsuccessfully. TAP 13 and later can override this with the `ignore_exit` pragma.
- `--tapversion N` selects the default TAP version.
- `--trap` prints a partial summary and saves completed results on Ctrl-C when saving was requested.
- `-r, --recurse` descends through directories. Repeat `--ext EXT` to select extensions.
- A positional `-` appends names read from stdin, one per line.
- `-s, --shuffle` shuffles the selection. `--reverse` reverses it. `-D, --dry` prints it.
- `--rc FILE` loads options from a file. `--norc` suppresses the default files.
- `-V, --version` prints the version.

## Display

- `-v, --verbose` prints TAP. `-q, --quiet` suppresses TAP details. `-Q, --QUIET` displays the summary.
- `-f, --failures`, `-o, --comments` and `--directives` display selected TAP lines. `-p, --parse` shows all TAP parse errors.
- `-c, --color` enables color. `--nocolor` disables it.
- `--utf` and `--noutf` select Unicode or ASCII indicators.
- `--count` and `--nocount` control live assertion counts. `--poll MS` sets their refresh interval.
- `-x` expands one subtest level. `--expand N` sets the depth.
- `--width N` sets the progress layout width, with a minimum of 28 columns. The default fits the longest test name and status field, capped at the terminal width. On a terminal, expanded subtests use the full terminal width by default.

Concurrent runs show completed test files over the scheduled total, such as
`[001/100]`, followed by a spinner.
- `--timer` shows per-test times. `--normalize` normalizes displayed TAP.

Redirected output groups TAP by test and uses plain text. Use `--formatter TAP::Formatter::Console` or `--formatter TAP::Formatter::File` to select the built-in output format explicitly. The console formatter honors `NO_COLOR` and `ANSI_COLORS_DISABLED` and uses `HARNESS_SUMMARY_COLOR_SUCCESS` and `HARNESS_SUMMARY_COLOR_FAIL` for the success and failure colors.

Emitters receive `HARNESS_ACTIVE=1`, `HARNESS_VERSION=4.01` and `TAP_VERSION=14` for compatibility with the fork. `--verbose` also sets `TEST_VERBOSE=1` and `HARNESS_IS_VERBOSE=1`.

## Run history

`--state=failed,save` reruns previous failures and saves the results. Selectors include `last`, `failed`, `passed`, `all`, `todo`, `hot`, `slow`, `fast`, `new`, `old` and `fresh`. Append `:N` to limit a selector. The `adrian` alias applies `hot,all,save`.

`--statefile FILE` overrides the platform default (`.prove` or `_prove`).
The persistent guard has the same path plus `.lock`. It is held only while saving. Process exit releases it automatically. After three seconds of contention zprove reports the guard path and recorded PID.

## Scheduling rules and archives

Use repeated `--rules seq=GLOB` or `--rules par=GLOB`. The first matching rule claims each test. Unmatched tests run sequentially after the explicit rules. Set `HARNESS_RULESFILE` or use `testrules.yml` to define nested YAML `seq` and `par` groups.

Use `-a, --archive DEST` to write raw TAP streams and `meta.yml` to an existing directory or a `.tar`, `.tar.gz` or `.tgz` file.
