import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parse } from 'yaml';

const bin = fileURLToPath(new URL('../bin/zprove.js', import.meta.url));
const emitter = fileURLToPath(new URL('./fixtures/emitter.js', import.meta.url));
let directory;
let state;

function args(list) {
  return [bin, '--norc', '--statefile', state, ...list];
}

function invoke(list) {
  return spawnSync(process.execPath, args(list), { encoding: 'utf8', cwd: directory, timeout: 5000 });
}

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'zprove state '));
  state = path.join(directory, '.prove');
  for (const name of ['pass.tap', 'fail.tap']) {
    writeFileSync(path.join(directory, name), '1..1\n' + (name === 'fail.tap' ? 'not ok' : 'ok') + ' 1\n');
  }
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

test('updates an existing version 1 history file and preserves unrelated records', () => {
  copyFileSync(new URL('./fixtures/history-v1.yml', import.meta.url), state);
  expect(invoke(['--state=failed,save']).status).toBe(1);
  const saved = parse(readFileSync(state, 'utf8'));
  expect(saved.generation).toBe(2);
  expect(saved.tests['pass.tap']).toMatchObject({ gen: 1, total_passes: 1 });
  expect(saved.tests['fail.tap']).toMatchObject({ gen: 2, total_failures: 2, last_result: 2 });
  expect(invoke(['--state=last', '--dry']).stdout.trim()).toBe('fail.tap');
});

test('independent writers preserve both observations and a single generation per save', async () => {
  const writers = ['pass.tap', 'fail.tap'].map(name => spawn(process.execPath, args(['--state=save', name]), {
    cwd: directory, stdio: 'ignore'
  }));
  const codes = await Promise.all(writers.map(writer => new Promise((resolve, reject) => {
    writer.once('error', reject);
    writer.once('exit', resolve);
  })));
  expect(codes).toEqual([0, 1]);
  const saved = parse(readFileSync(state, 'utf8'));
  expect(saved.generation).toBe(2);
  expect(Object.keys(saved.tests).sort()).toEqual(['fail.tap', 'pass.tap']);
  expect(readFileSync(state + '.lock', 'ascii').trim()).toMatch(/^\d+$/);
});

test('uses the last save for current fields and keeps the opposite outcome', async () => {
  const file = path.join(directory, 'verdict.cjs');
  writeFileSync(file, "console.log('1..1');console.log(process.env.OUTCOME==='fail'?'not ok 1':'ok 1')");
  const waiting = spawn(process.execPath, args(['-v', '--state=save', '--exec', `"${process.execPath}"`, 'verdict.cjs', emitter, '::', 'barrier']), {
    cwd: directory, env: { ...process.env, OUTCOME: 'fail' }, stdio: ['pipe', 'pipe', 'pipe']
  });
  const exited = new Promise(resolve => waiting.once('exit', resolve));
  try {
    let output = '';
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Emitter did not reach the barrier')), 3000);
      waiting.once('error', reject);
      waiting.stdout.on('data', chunk => {
        output += chunk;
        if (output.includes('ok 1 - before release')) {
          clearTimeout(timeout);
          resolve();
        }
      });
    });
    expect(invoke(['--state=save', '--exec', `"${process.execPath}"`, 'verdict.cjs']).status).toBe(0);
    const initial = parse(readFileSync(state, 'utf8')).tests['verdict.cjs'];
    waiting.stdin.end('release\n');
    expect(await exited).toBe(1);
    const result = parse(readFileSync(state, 'utf8')).tests['verdict.cjs'];
    expect(result).toMatchObject({ last_result: 2, total_passes: 1, total_failures: 1, last_pass_time: initial.last_pass_time });
    expect(result.last_run_time).toBeLessThan(result.last_pass_time);
  } finally {
    if (waiting.exitCode === null) {
      waiting.kill();
      await exited;
    }
  }
});

test('times out with the owner PID and reuses the guard after the holder dies', { timeout: 12000 }, async () => {
  const helper = fileURLToPath(new URL('./fixtures/hold-state.js', import.meta.url));
  const holder = spawn(process.execPath, [helper, state + '.lock'], {
    cwd: directory, stdio: ['ignore', 'ignore', 'inherit', 'ipc']
  });
  const exited = new Promise(resolve => holder.once('close', resolve));
  try {
    await new Promise((resolve, reject) => {
      holder.once('message', resolve);
      holder.once('error', reject);
      holder.once('exit', code => reject(new Error(`State helper exited with ${code}`)));
    });
    const before = performance.now();
    const result = invoke(['--state=save', 'pass.tap']);
    expect(result.status).toBe(1);
    expect(performance.now() - before).toBeGreaterThanOrEqual(3000);
    expect(result.stderr).toContain(`State lock held: ${state}.lock (PID ${holder.pid})`);
  } finally {
    holder.kill();
    await exited;
  }
  expect(invoke(['--state=save', 'pass.tap']).status).toBe(0);
});
