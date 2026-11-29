import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { extract } from 'tar';
import { parse } from 'yaml';

const bin = fileURLToPath(new URL('../bin/zprove.js', import.meta.url));
let directory;
function run(...args) {
  return spawnSync(process.execPath, [bin, '--norc', ...args], { cwd: directory, encoding: 'utf8', timeout: 5000 });
}

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'zprove archive '));
  for (const name of ['alpha', 'beta']) {
    mkdirSync(path.join(directory, name));
    writeFileSync(path.join(directory, name, 'a.tap'), '1..1\nok 1 - ' + name + '\n');
  }
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

test.each(['out.tar', 'out.tgz', 'out.tar.gz'])('matches reference member bytes and metadata in %s', async destination => {
  for (const name of ['reference', 'actual']) mkdirSync(path.join(directory, name));
  await extract({ cwd: path.join(directory, 'reference'), file: fileURLToPath(new URL('./fixtures/archive-v1.tgz', import.meta.url)) })
    .catch(error => { throw new Error('Extracting reference fixture failed', { cause: error }); });
  const result = run('-a', destination, 'alpha/a.tap', 'beta/a.tap');
  expect(result.status, result.stderr).toBe(0);
  await extract({ cwd: path.join(directory, 'actual'), file: path.join(directory, destination) })
    .catch(error => { throw new Error('Extracting generated archive failed', { cause: error }); });
  const data = (dir, name) => readFileSync(path.join(directory, dir, name), 'utf8');
  for (const name of ['alpha/a.tap', 'beta/a.tap']) expect(data('actual', name)).toBe(data('reference', name));
  const metadata = parse(data('actual', 'meta.yml'));
  expect(metadata.file_order).toEqual(parse(data('reference', 'meta.yml')).file_order);
  expect(metadata.file_attributes.map(record => record.description)).toEqual(metadata.file_order);
});

test('directory aliases share a spool and root meta.yml is metadata', () => {
  mkdirSync(path.join(directory, 'out'));
  writeFileSync(path.join(directory, 'out', 'unrelated'), 'keep');
  writeFileSync(path.join(directory, 'meta.yml'), '1..1\nok 1\n');
  expect(run('-a', 'out', 'alpha/a.tap', './alpha/a.tap', 'meta.yml').status).toBe(0);
  const saved = parse(readFileSync(path.join(directory, 'out', 'meta.yml'), 'utf8'));
  expect(saved.file_order).toEqual(['alpha/a.tap', './alpha/a.tap', 'meta.yml']);
  expect(readFileSync(path.join(directory, 'out', 'unrelated'), 'utf8')).toBe('keep');
});

test('a destination-open failure follows the state commit', () => {
  const result = run('--state=save', '--statefile', 'state', '-a', 'missing/out.tgz', 'alpha/a.tap');
  expect(result.status).toBe(1);
  expect(parse(readFileSync(path.join(directory, 'state'), 'utf8')).tests['alpha/a.tap'].total_passes).toBe(1);
});
