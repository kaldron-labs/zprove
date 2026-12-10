import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parse } from 'yaml';

const bin = fileURLToPath(new URL('../bin/zprove.js', import.meta.url));
const emitter = fileURLToPath(new URL('./fixtures/emitter.js', import.meta.url));
const holdState = fileURLToPath(new URL('./fixtures/hold-state.js', import.meta.url));
const interpreter = ['--exec', `"${process.execPath}"`];
let directory;

beforeEach(() => { directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'zprove run '))); });
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function fixture(name) {
  copyFileSync(emitter, path.join(directory, name));
}

function read(name) {
  return readFileSync(path.join(directory, name), 'utf8');
}

function exists(name) {
  return existsSync(path.join(directory, name));
}

function start(args) {
  const child = spawn(process.execPath, [bin, '--norc', ...args], { cwd: directory, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const result = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', status => resolve({ status, stdout, stderr }));
  });
  function afterDiagnostic(text, action) {
    function onData() {
      if (!stderr.includes(text)) return;
      child.stderr.off('data', onData);
      action();
    }
    child.stderr.on('data', onData);
    onData();
  }
  return { child, result, afterDiagnostic, get stdout() { return stdout; } };
}

test('buffers redirected merged TAP until the emitter finishes', async () => {
  const run = start(['-vm', '--exec', `"${process.execPath}"`, emitter, '::', 'barrier', 'ready']);
  try {
    await expect.poll(() => existsSync(path.join(directory, 'ready'))).toBe(true);
    expect(run.stdout).toBe('');
    run.child.stdin.end('go\n');
    const result = await run.result;
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('ok 1 - before release\nok 2 - after release');
  } finally {
    if (run.child.exitCode === null) run.child.kill();
  }
});

test.each(['directory', 'tar'])('bailout leaves queued jobs unstarted and the %s archive unfinalized', async form => {
  writeFileSync(path.join(directory, 'done.cjs'), "console.log('1..1\\nok 1 - completed')");
  writeFileSync(path.join(directory, 'blocked.cjs'), "setTimeout(()=>{},1500)");
  writeFileSync(path.join(directory, 'trigger.cjs'), "setTimeout(()=>console.log('Bail out! deliberately'),100)");
  writeFileSync(path.join(directory, 'queued.cjs'), "require('node:fs').writeFileSync('queued-started','1')");
  const destination = form === 'tar' ? 'archive.tar' : 'out';
  if (form === 'tar') writeFileSync(path.join(directory, destination), 'prior archive');
  else mkdirSync(path.join(directory, destination));
  const startTime = performance.now();
  const run = start(['-j2', '--exec', `"${process.execPath}"`, '--state=save', '--statefile', 'state',
    '-a', destination, 'done.cjs', 'blocked.cjs', 'trigger.cjs', 'queued.cjs']);
  const result = await run.result;
  expect(performance.now() - startTime).toBeLessThan(1450);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('Test run interrupted!');
  expect(result.stderr).toContain('FAILED--Further testing stopped: deliberately');
  expect(existsSync(path.join(directory, 'queued-started'))).toBe(false);
  const history = parse(readFileSync(path.join(directory, 'state'), 'utf8'));
  expect(Object.keys(history.tests).sort()).toEqual(['done.cjs', 'trigger.cjs']);
  if (form === 'tar') expect(readFileSync(path.join(directory, destination), 'utf8')).toBe('prior archive');
  else {
    expect(existsSync(path.join(directory, destination, 'blocked.cjs'))).toBe(true);
    expect(existsSync(path.join(directory, destination, 'meta.yml'))).toBe(false);
  }
});

test.skipIf(process.platform === 'win32').each([false, true])('parallel Ctrl-C with trap=%s', async trap => {
  writeFileSync(path.join(directory, 'done.cjs'), "console.log('1..1\\nnot ok 1 - completed')");
  writeFileSync(path.join(directory, 'block.cjs'), "console.log('1..1\\n# waiting');setTimeout(()=>{},1200)");
  writeFileSync(path.join(directory, 'other.cjs'), "console.error('interrupt here');setTimeout(()=>{},1200)");
  writeFileSync(path.join(directory, 'queued.cjs'), "require('node:fs').writeFileSync('queued-started','1')");
  writeFileSync(path.join(directory, 'archive.tar'), 'prior archive');
  const run = start(['-j2', '-v', ...(trap ? ['--trap'] : []), '--exec', `"${process.execPath}"`,
    '--state=save', '--statefile', 'state', '-a', 'archive.tar', 'done.cjs', 'block.cjs', 'other.cjs', 'queued.cjs']);
  run.afterDiagnostic('interrupt here', () => run.child.kill('SIGINT'));
  const result = await run.result;
  expect(result.status).toBe(trap ? 0 : 130);
  expect(result.stdout.includes('Test run interrupted!')).toBe(trap);
  expect(existsSync(path.join(directory, 'queued-started'))).toBe(false);
  expect(readFileSync(path.join(directory, 'archive.tar'), 'utf8')).toBe('prior archive');
  expect(existsSync(path.join(directory, 'state'))).toBe(trap);
  if (trap) expect(Object.keys(parse(readFileSync(path.join(directory, 'state'), 'utf8')).tests)).toEqual(['done.cjs']);
});

test.skipIf(process.platform !== 'win32').each(['bat', 'cmd'])('passes spaced and literal arguments through a Windows .%s', async extension => {
  const fixture = `batch emitter.${extension}`;
  writeFileSync(path.join(directory, 'arguments.cjs'), "console.log('1..1');console.log('ok 1 - '+JSON.stringify(process.argv.slice(2)));process.exitCode=7");
  writeFileSync(path.join(directory, fixture), `@echo off\r\n"${process.execPath}" "%~dp0arguments.cjs" %*\r\nexit /b %ERRORLEVEL%\r\n`);
  const result = await start(['-vm', fixture, '::', 'two words', '', 'a&b']).result;
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('["two words","","a&b"]');
  expect(result.stdout).toContain('Non-zero exit status: 7');
});


test('captures separate stderr for parallel emitters while archiving live TAP', async () => {
  fixture('pass.mjs');
  fixture('fail.mjs');
  mkdirSync(path.join(directory, 'archive'));
  const result = await start(['-vj2', '-l', 'logs with spaces', '-a', 'archive',
    ...interpreter, 'pass.mjs', 'fail.mjs', '::', 'diagnostic']).result;
  expect(result).toMatchObject({ status: 1, stderr: '' });
  expect(result.stdout).toContain('ok 1 - pass');
  expect(result.stdout).toContain('not ok 1 - fail');
  expect(read('logs with spaces/pass.mjs.log')).toBe('pass\n');
  expect(read('logs with spaces/fail.mjs.log')).toBe('fail\n');
  expect(read('archive/pass.mjs')).toBe('1..1\nok 1 - pass\n');
  expect(read('archive/fail.mjs')).toBe('1..1\nnot ok 1 - fail\n');
});

test('starts both captured emitters before either can finish', async () => {
  const names = ['first.cjs', 'second.cjs'];
  const program = `
    const fs = require('node:fs');
    const name = require('node:path').basename(process.argv[1]);
    fs.writeFileSync(name + '.ready', '');
    process.stderr.write(name);
    const timer = setInterval(() => {
      if (!fs.existsSync('release')) return;
      clearInterval(timer);
      console.log('1..1\\nok 1');
    }, 10);
    setTimeout(() => process.exit(2), 4000).unref();
  `;
  for (const name of names) writeFileSync(path.join(directory, name), program);
  const run = start(['-j2', '-l', 'logs', ...interpreter, ...names]);
  try {
    await expect.poll(() => names.every(name => exists(name + '.ready'))).toBe(true);
    writeFileSync(path.join(directory, 'release'), '');
    expect(await run.result).toMatchObject({ status: 0, stderr: '' });
    for (const name of names) expect(read(`logs/${name}.log`)).toBe(name);
  } finally {
    if (run.child.exitCode === null) {
      run.child.kill();
      await run.result;
    }
  }
});

test('rotates eight generations and creates an empty log for a silent emitter', async () => {
  fixture('pass.mjs');
  for (let i = 1; i <= 10; i++) {
    const result = await start(['--logdir', 'logs', ...interpreter, 'pass.mjs', '::', 'diagnostic', String(i)]).result;
    expect(result).toMatchObject({ status: 0, stderr: '' });
    expect(result.stdout).toContain('Result: PASS');
  }
  expect(read('logs/pass.mjs.log')).toBe('10\n');
  for (let i = 1; i <= 8; i++) expect(read(`logs/pass.mjs.log.${i}`)).toBe(`${10 - i}\n`);
  expect(exists('logs/pass.mjs.log.9')).toBe(false);
  expect(await start(['-l', 'logs', ...interpreter, 'pass.mjs']).result).toMatchObject({ status: 0, stderr: '' });
  expect(read('logs/pass.mjs.log')).toBe('');
});

test.each([false, true])('rotates only the contiguous backup prefix with current=%s', async current => {
  fixture('pass.mjs');
  mkdirSync(path.join(directory, 'logs'));
  const log = 'logs/pass.mjs.log';
  writeFileSync(path.join(directory, log + '.1'), 'A');
  if (current) {
    writeFileSync(path.join(directory, log), 'B');
    writeFileSync(path.join(directory, log + '.3'), 'C');
  }
  expect(await start(['-l', 'logs', ...interpreter, 'pass.mjs', '::', 'diagnostic']).result)
    .toMatchObject({ status: 0, stderr: '' });
  expect(read(log)).toBe('pass\n');
  expect(read(log + '.2')).toBe('A');
  if (current) {
    expect(read(log + '.1')).toBe('B');
    expect(read(log + '.3')).toBe('C');
  } else expect(exists(log + '.1')).toBe(false);
});

test.each(['', '.2'])('reports a non-file at generation %s without mutating files or launching', async suffix => {
  writeFileSync(path.join(directory, 'start.cjs'), "require('node:fs').writeFileSync('started', 'yes')");
  mkdirSync(path.join(directory, 'logs'));
  const log = 'logs/start.cjs.log';
  mkdirSync(path.join(directory, log + suffix));
  writeFileSync(path.join(directory, log + '.1'), 'A');
  if (suffix) writeFileSync(path.join(directory, log), 'B');
  const result = await start(['-l', 'logs', ...interpreter, 'start.cjs']).result;
  expect(result.status).toBe(1);
  expect(result.stdout).toContain(path.join(directory, log + suffix));
  expect(read(log + '.1')).toBe('A');
  if (suffix) expect(read(log)).toBe('B');
  expect(exists('logs/start.cjs.log.3')).toBe(false);
  expect(exists('started')).toBe(false);
});

test('reports a launch failure with capture enabled', async () => {
  const result = await start(['-l', 'logs', 'missing-program']).result;
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('ENOENT');
  expect(read('logs/missing-program.log')).toBe('');
});

test('rejects duplicate basenames before opening any log', async () => {
  const names = ['first/pass.mjs', 'second/pass.mjs'];
  for (const name of names) {
    mkdirSync(path.join(directory, path.dirname(name)));
    fixture(name);
  }
  const result = await start(['-j2', '-l', 'logs', ...interpreter, ...names]).result;
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Duplicate log destination:');
  expect(result.stderr).toContain(path.join(directory, 'logs', 'pass.mjs.log'));
  expect(exists('logs')).toBe(false);
});

test('uses filesystem case rules when comparing destinations', async () => {
  const names = ['first/pass.mjs', 'second/Pass.mjs'];
  for (const name of names) {
    mkdirSync(path.join(directory, path.dirname(name)));
    fixture(name);
  }
  const caseInsensitive = exists('first/PASS.mjs');
  const result = await start(['-j2', '-l', 'logs', ...interpreter, ...names]).result;
  expect(result.status).toBe(caseInsensitive ? 1 : 0);
  if (caseInsensitive) {
    expect(result.stderr).toContain('Duplicate log destination:');
    expect(readdirSync(path.join(directory, 'logs'))).toEqual([]);
  } else {
    expect(read('logs/pass.mjs.log')).toBe('');
    expect(read('logs/Pass.mjs.log')).toBe('');
  }
});

test('replaying saved TAP creates no log directory', async () => {
  writeFileSync(path.join(directory, 'saved.tap'), '1..1\nok 1 - replay\n');
  const result = await start(['-v', '-l', 'logs', 'saved.tap']).result;
  expect(result.stdout).toContain('ok 1 - replay');
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(exists('logs')).toBe(false);
});

test('forwards diagnostics to redirected stderr even when Z_LOGDIR is set', () => {
  for (const name of ['pass.mjs', 'fail.mjs']) fixture(name);
  const logs = path.join(directory, 'logs');
  mkdirSync(logs);
  const stderr = openSync(path.join(directory, 'redirected'), 'w');
  try {
    const result = spawnSync(process.execPath, [bin, '--norc', '-v', ...interpreter,
      'pass.mjs', 'fail.mjs', '::', 'diagnostic'], {
      cwd: directory, env: { ...process.env, Z_LOGDIR: logs }, stdio: ['ignore', 'pipe', stderr],
      encoding: 'utf8', timeout: 5000
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('ok 1 - pass');
    expect(result.stdout).toContain('not ok 1 - fail');
  } finally {
    closeSync(stderr);
  }
  expect(read('redirected')).toBe('pass\nfail\n');
  expect(readdirSync(logs)).toEqual([]);
});

test('independent runners rotate a live emitter log and preserve bytes from its inherited fd', async () => {
  fixture('pass.mjs');
  const args = ['-l', 'logs', ...interpreter, 'pass.mjs', '::', 'diagnostic'];
  const first = start([...args, 'older', 'barrier', 'ready']);
  try {
    await expect.poll(() => exists('ready')).toBe(true);
    expect(read('logs/pass.mjs.log')).toBe('older\n');
    const second = await start([...args, 'newer', 'subprocess']).result;
    expect(second).toMatchObject({ status: 0, stderr: '' });
    first.child.stdin.end('go\n');
    expect(await first.result).toMatchObject({ status: 0, stderr: '' });
    expect(read('logs/pass.mjs.log')).toBe('newer\ndescendant\n');
    expect(read('logs/pass.mjs.log.1')).toBe('older\nafter release\n');
    expect(exists('logs/pass.mjs.log.lock')).toBe(true);
  } finally {
    if (first.child.exitCode === null) {
      first.child.stdin.end('go\n');
      await first.result;
    }
  }
});

async function withLogGuard(runTest) {
  const logs = path.join(directory, 'logs');
  mkdirSync(logs);
  writeFileSync(path.join(directory, 'waiting.cjs'), "require('node:fs').writeFileSync('waiting-started', 'yes')");
  const holder = spawn(process.execPath, [holdState, path.join(logs, 'waiting.cjs.log.lock')], {
    cwd: directory, stdio: ['ignore', 'ignore', 'inherit', 'ipc']
  });
  const exited = new Promise(resolve => holder.once('exit', resolve));
  try {
    await new Promise((resolve, reject) => {
      holder.once('message', resolve);
      holder.once('error', reject);
      holder.once('exit', code => reject(new Error(`Guard helper exited with ${code}`)));
    });
    await runTest();
    expect(exists('waiting-started')).toBe(false);
    expect(exists('logs/waiting.cjs.log')).toBe(false);
    expect(exists('logs/waiting.cjs.log.lock')).toBe(true);
  } finally {
    if (holder.connected) holder.disconnect();
    await exited;
  }
}

test('reports a timed-out log guard as a failed launch', { timeout: 10000 }, async () => {
  await withLogGuard(async () => {
    const result = await start(['-l', 'logs', ...interpreter, 'waiting.cjs']).result;
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`Timed out waiting for ${path.join(directory, 'logs', 'waiting.cjs.log.lock')}`);
  });
});

test.skipIf(process.platform === 'win32')('interrupts log guard wait before spawning the emitter', async () => {
  await withLogGuard(async () => {
    writeFileSync(path.join(directory, 'ready.cjs'), "require('node:fs').writeFileSync('ready', 'yes');console.log('1..1\\nok 1')");
    const run = start(['-j2', '-l', 'logs', ...interpreter, 'waiting.cjs', 'ready.cjs']);
    try {
      await expect.poll(() => exists('ready')).toBe(true);
      run.child.kill('SIGINT');
      expect(await run.result).toMatchObject({ status: 130, stderr: '' });
    } finally {
      if (run.child.exitCode === null) {
        run.child.kill();
        await run.result;
      }
    }
  });
});
