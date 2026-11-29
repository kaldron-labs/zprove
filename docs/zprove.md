# zprove

Run executables and scripts that emit TAP, or replay TAP from saved files.

    zprove [options] [emitters] [:: arguments]

Discover `t/*.t` when no inputs or history selectors are supplied.
Use `--help` for this usage or `--man` for the full manual.

Common options include `-j/--jobs N`, `-e/--exec COMMAND`, `-m/--merge`,
`--tapversion N`, `-v/--verbose`, `--state SELECTORS`, and `-a/--archive DEST`.

## Running tests

- `-j, --jobs N` sets the maximum number of concurrent emitters.
- `-e, --exec COMMAND` chooses an interpreter and optional arguments. An empty command requests direct execution.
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

- `-v, --verbose` prints TAP. `-q, --quiet` suppresses progress rows. `-Q, --QUIET` displays the summary.
- `-f, --failures`, `-o, --comments`, `-p, --parse` and `--directives` display selected TAP lines.
- `-c, --color, --colour` enable color. `--nocolor` and `--nocolour` disable it.
- `--utf` and `--noutf` select Unicode or ASCII indicators.
- `--count` and `--nocount` control live assertion counts. `--poll MS` sets their refresh interval.
- `-x` expands one subtest level. `--expand N` sets the depth.
- `--width N` changes the progress layout width. `--timer` shows times. `--normalize` normalizes displayed TAP.

## Run history

`--state=failed,save` reruns previous failures and saves the results. Selectors include `last`, `failed`, `passed`, `all`, `todo`, `hot`, `slow`, `fast`, `new`, `old` and `fresh`. Append `:N` to limit a selector. The `adrian` alias applies `hot,all,save`.

`--statefile FILE` overrides the platform default (`.prove` or `_prove`).
The persistent guard has the same path plus `.lock`. It is held only while saving. Process exit releases it automatically. After three seconds of contention zprove reports the guard path and recorded PID.

## Scheduling rules and archives

Use repeated `--rules seq=GLOB` or `--rules par=GLOB`. The first matching rule claims each test. Unmatched tests run sequentially after the explicit rules. Set `HARNESS_RULESFILE` or use `testrules.yml` to define nested YAML `seq` and `par` groups.

Use `-a, --archive DEST` to write raw TAP streams and `meta.yml` to an existing directory or a `.tar`, `.tar.gz` or `.tgz` file.
