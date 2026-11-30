import { spawn } from 'node:child_process';
import { accessSync, constants, createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_TAP_VERSION } from './tap-parser.js';

const windows = process.platform === 'win32';

function isFile(candidate) {
  try {
    return statSync(candidate).isFile();
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

function executable(candidate) {
  if (!isFile(candidate)) return false;
  if (windows) return /\.(?:exe|com|bat|cmd)$/i.test(candidate);
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveProgram(name) {
  const envPath = Object.entries(process.env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? '';
  const dirs = /[/\\]/.test(name) || path.isAbsolute(name) ? [''] : ['', ...envPath.split(path.delimiter)];
  const extensions = windows && !path.extname(name)
    ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';')
    : [];
  for (const dir of dirs) {
    const absolute = path.resolve(dir, name);
    for (const extension of ['', ...extensions]) {
      if (executable(absolute + extension)) return absolute + extension;
    }
  }
  return null;
}

export function sourceFor(name, options) {
  const file = path.resolve(name);
  const args = options.testArgs ?? [];
  if (options.exec?.length) {
    const [program, ...prefix] = options.exec;
    return { command: resolveProgram(program) ?? program, args: [...prefix, name, ...args] };
  }
  if (executable(file)) return { command: file, args };
  if (windows && !path.extname(name)) {
    for (const extension of ['.exe', '.com', '.bat', '.cmd']) {
      if (executable(file + extension)) return { command: file + extension, args };
    }
  }
  if (options.exec === undefined && isFile(file)) return { file };
  return { command: file, args };
}

function launch({ command, args }, stdio, env) {
  if (windows && /\.(?:bat|cmd)$/i.test(command)) {
    // cmd.exe expands percent references even inside quotes. Refuse inputs
    // whose literal meaning cannot be preserved by this quoting scheme.
    if ([command, ...args].some(value => /["%\r\n]/.test(value))) {
      throw new Error('Windows batch paths and arguments cannot contain quotes, percent signs or newlines');
    }
    const invocation = [command, ...args].map(value => `"${value}"`).join(' ');
    return spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/v:off', '/s', '/c', `"${invocation}"`], {
      windowsVerbatimArguments: true, stdio, env
    });
  }
  return spawn(command, args, { stdio, env });
}

export function openSource(source, { merge, verbose, verbosity }) {
  if (source.file) {
    const stdout = createReadStream(source.file);
    return { stdout, status: Promise.resolve({ code: 0 }), abandon: () => stdout.destroy() };
  }
  const env = { ...process.env, HARNESS_ACTIVE: '1', HARNESS_VERSION: '4.01', TAP_VERSION: String(MAX_TAP_VERSION) };
  if (verbose) env.TEST_VERBOSE = '1';
  if (verbosity > 0) env.HARNESS_IS_VERBOSE = '1';

  const child = merge
    ? spawn(process.execPath, [fileURLToPath(import.meta.url)], { stdio: ['inherit', 'pipe', 'inherit', 'ipc'], env })
    : launch(source, ['inherit', 'pipe', 'pipe'], env);
  let emitterStatus;
  let abandonStatus;
  const status = new Promise(resolve => {
    abandonStatus = resolve;
    child.once('error', error => resolve({ launchError: error.message }));
    child.on('message', value => { emitterStatus = value; });
    child.once('close', (code, signal) => {
      resolve(emitterStatus ?? (merge && !signal ? { launchError: 'Merge helper exited without emitter status' } : { code, signal }));
    });
  });
  if (merge) child.send(source, error => {
    if (error && child.connected) child.disconnect();
  });
  return {
    stdout: child.stdout,
    stderr: child.stderr,
    status,
    abandon() {
      abandonStatus({});
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (child.connected) child.disconnect();
      child.unref();
    }
  };
}

if (process.send && process.argv[1] === fileURLToPath(import.meta.url)) {
  process.once('message', source => {
    function send(status) {
      if (process.connected) process.send(status, () => {
        if (process.connected) process.disconnect();
      });
    }
    try {
      const child = launch(source, [0, 1, 1], process.env);
      child.once('error', error => send({ launchError: error.message }));
      child.once('exit', (code, signal) => send({ code, signal }));
      process.once('disconnect', () => child.unref());
    } catch (error) {
      send({ launchError: error.message });
    }
  });
}
