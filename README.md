# zprove

Run any program that emits TAP and get a live terminal report with colors, nested progress, and millisecond timing. The command also reads saved TAP files, schedules parallel jobs, preserves version 1 test history, and writes TAP archives.

## Install

```sh
npm install --global zprove
pnpm add --global zprove
```

Requires Node.js 22.12 or later.

## Run

```sh
zprove -j2 ./my-emitter ./another-emitter
zprove --exec python3 check.py
zprove captured.tap
zprove --state=failed,save
```

Run `zprove --help` for usage or `zprove --man` for the [full option reference](docs/zprove.md).

## Development

```sh
pnpm install --frozen-lockfile
pnpm test
```

The test suite uses a C compiler on Linux and macOS to exercise a native emitter through the packaged CLI.

## License

MIT. See [LICENSE](LICENSE).
