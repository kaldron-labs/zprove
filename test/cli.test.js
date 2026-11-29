import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('version, manual and CLI names', () => {
  expect(run(['--version']).stdout).toBe('zprove 0.1.0\n');
  expect(run(['--man']).stdout).toContain('## Run history');
  expect(run(['--force']).status).toBe(1);
  expect(run(['--no-colour', '--no-count', '--no-utf', 'pass.tap']).status).toBe(0);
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

for (const { flags, stdout, exitCode } of displays) {
  test(`redirected display ${flags.join(' ') || 'default'}`, () => {
    const result = run([...flags, 'pass.tap', 'fail.tap', 'skip-all.tap']);
    expect(result.status).toBe(exitCode);
    const normalized = result.stdout.replace(/\d+ms/g, '<ms>').replace(/^\[\d\d:\d\d:\d\d[^\]]*\]/gm, '[<clock>]');
    expect(normalized).toBe(stdout);
  });
}
