# zprove

[![CI/CD](https://github.com/kaldron-labs/zprove/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/kaldron-labs/zprove/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/kaldron-labs/zprove)](https://github.com/kaldron-labs/zprove/releases/latest)
[![Node.js 22.12 or later](https://img.shields.io/badge/Node.js-%E2%89%A522.12-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

`zprove` is a port of `prove` from Perl's `Test::Harness` to `node.js`.

`zprove` runs any program that emits TAP and prints a live terminal report with colors, nested progress, and millisecond timing. `zprove` is compatible with Perl `prove` saved TAP files and archives. `zprove` schedules parallel jobs, preserves version 1 test history, and writes TAP archives.

## Install

Requires Node.js 22.12 or later. Choose one package manager to install the [GitHub release](https://github.com/kaldron-labs/zprove/releases).
No local build is required.

### npm

```sh
npm install --global --allow-remote=root https://github.com/kaldron-labs/zprove/releases/download/v0.2.0/zprove-0.2.0.tgz
```

The `--allow-remote=root` flag lets npm 12 install the specified GitHub URL. Older npm versions can omit it.

### pnpm

```sh
pnpm add --global https://github.com/kaldron-labs/zprove/releases/download/v0.2.0/zprove-0.2.0.tgz
```

If pnpm reports that its global bin directory is missing, run `pnpm setup` and open a new shell.

## Run

```sh
zprove -j2 ./my-emitter ./another-emitter
zprove --exec python3 check.py
zprove captured.tap
zprove --state=failed,save
```

Run `zprove --help` (or `zprove -h`) for usage and options. See the [full option reference](docs/zprove.md) for details.

## Development

```sh
pnpm install --frozen-lockfile
pnpm test
```

The test suite uses a C compiler on Linux and macOS to exercise a native emitter through the packaged CLI.

## License

MIT. See [LICENSE](LICENSE).
