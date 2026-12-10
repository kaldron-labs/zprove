import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, expect, test } from 'vitest';

const executable = fileURLToPath(new URL('../bin/zprove.js', import.meta.url));
const emitter = fileURLToPath(new URL('./fixtures/emitter.js', import.meta.url));
const displays = JSON.parse(readFileSync(new URL('./fixtures/display-cases.json', import.meta.url)));
let directory;

function run(args, input) {
  return spawnSync(process.execPath, [executable, '--norc', ...args], {
    cwd: directory, input, encoding: 'utf8', timeout: 5000
  });
}

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'zprove cli '));
  for (const [name, text] of Object.entries({
    'pass.tap': '1..1\nok 1\n', 'fail.tap': '1..1\nnot ok 1\n',
    'skip-all.tap': '1..0 # SKIP unavailable\n'
  })) writeFileSync(path.join(directory, name), text);
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

test('version and CLI names', () => {
  expect(run(['--version']).stdout).toBe('zprove 0.2.0\n');
  expect(run(['--man']).status).toBe(1);
  expect(run(['-H']).status).toBe(1);
  expect(run(['--force']).status).toBe(1);
  expect(run(['--no-colour', '--no-count', '--no-utf', 'pass.tap']).status).toBe(0);
});

test('prints plain-text usage and options to stdout and exits before running tests', () => {
  const result = run(['--help', 'fail.tap']);
  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  expect(result.stdout).toMatch(/^Usage: zprove /);
  for (const option of ['--help', '--version', '--jobs', '--state', '--rules', '--archive', '--color', '--nocolor']) {
    expect(result.stdout).toContain(option);
  }
  expect(result.stdout).not.toMatch(/^#|`|--man|colour|Result:/m);
  for (const alias of ['-h', '-?']) {
    expect(run([alias])).toMatchObject({ status: 0, stdout: result.stdout, stderr: '' });
  }
});

test.each(['--version', '--help', '--dry'])('%s does not create log files or directories', flag => {
  const result = run(['-l', 'logs with spaces', flag, '--exec', `"${process.execPath}"`, emitter]);
  expect(result.status).toBe(0);
  expect(existsSync(path.join(directory, 'logs with spaces'))).toBe(false);
});

test.each(['-l', '--logdir'])('%s rejects merged stderr', flag => {
  const result = run([flag, 'logs', '--merge', 'pass.tap']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('--merge cannot be used with --logdir');
  expect(existsSync(path.join(directory, 'logs'))).toBe(false);
});

test('appends names from stdin after explicit selections', () => {
  expect(run(['-D', 'pass.tap', '-', 'skip-all.tap'], 'fail.tap\n').stdout)
    .toBe('pass.tap\nskip-all.tap\nfail.tap\n');
});

test('uses a single live stdout and stderr stream for a merged emitter', () => {
  const result = run(['-vm', '--exec', `"${process.execPath}"`, emitter, '::', 'merge']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('1..3\nok 1 - stdout\nok 2 - stderr\nok 3 - final');
  expect(result.stderr).toBe('');
});

test('distinguishes TAP and process failures', () => {
  const args = ['--exec', `"${process.execPath}"`, emitter, '::', 'exit', '7'];
  expect(run(args).status).toBe(1);
  expect(run(['--ignore-exit', ...args]).status).toBe(0);
});

test.each(['-v', '-vm'])('sets the fork harness environment for %s emitters', flags => {
  const result = run([flags, '--tapversion=12', '--exec', `"${process.execPath}"`, emitter, '::', 'environment']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('["1","4.01","14","1","1"]');
});

test('parse shows every error without enabling verbose TAP', () => {
  writeFileSync(path.join(directory, 'malformed.tap'), '1..7\n' + 'ok 10\n'.repeat(7));
  const compact = run(['malformed.tap']);
  const expanded = run(['-p', 'malformed.tap']);
  expect(compact.stdout.match(/Tests out of sequence/g)).toHaveLength(5);
  expect(expanded.stdout.match(/Tests out of sequence/g)).toHaveLength(7);
  expect(expanded.stdout).not.toContain('\nok 10\n');
});

test('selects the requested built-in formatter for redirected output', () => {
  expect(run(['--formatter=TAP::Formatter::Console', 'pass.tap']).stdout).toContain(' ✓\n');
  expect(run(['--formatter=TAP::Formatter::File', 'pass.tap']).stdout).toContain(' ok\n');
  expect(run(['--formatter=Unsupported', 'pass.tap']).status).toBe(1);
});

for (const { flags, stdout, exitCode } of displays) {
  test(`redirected display ${flags.join(' ') || 'default'}`, () => {
    const result = run([...flags, 'pass.tap', 'fail.tap', 'skip-all.tap']);
    expect(result.status).toBe(exitCode);
    const normalized = result.stdout.replace(/<?\d+ms/g, '<ms>').replace(/^\[\d\d:\d\d:\d\d[^\]]*\]/gm, '[<clock>]');
    expect(normalized).toBe(stdout);
  });
}
