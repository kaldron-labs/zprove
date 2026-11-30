import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parse } from 'yaml';

const bin = fileURLToPath(new URL('../bin/zprove.js', import.meta.url));
const emitter = fileURLToPath(new URL('./fixtures/emitter.js', import.meta.url));
let directory;

beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'zprove run ')); });
afterEach(() => rmSync(directory, { recursive: true, force: true }));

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
