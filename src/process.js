import { spawn } from 'node:child_process';
import {
  accessSync, closeSync, constants, createReadStream, lstatSync, mkdirSync, mkdtempSync,
  openSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync
} from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openStateGuard } from './state.js';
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

function logName(name) {
  return path.basename(name) + '.log';
}

export function captureSources(names, options) {
  const sources = new Map();
  const destinations = new Set();
  const folded = new Set();
  let needsCaseCheck = false;
  for (const name of names) {
    const source = sourceFor(name, options);
    sources.set(name, source);
    if (source.file) continue;
    const filename = logName(name);
    if (destinations.has(filename)) throw new Error(`Duplicate log destination: ${path.join(options.logdir, filename)}`);
    destinations.add(filename);
    const key = filename.toUpperCase();
    needsCaseCheck ||= folded.has(key) || /[^\x00-\x7f]/.test(filename);
    folded.add(key);
  }
  if (destinations.size < 2 || !needsCaseCheck) return sources;

  // Filesystems can apply different case rules even on the same host.
  mkdirSync(options.logdir, { recursive: true });
  const probe = mkdtempSync(path.join(options.logdir, '.zprove-names-'));
  try {
    for (const filename of destinations) {
      try {
        writeFileSync(path.join(probe, filename), '', { flag: 'wx' });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        throw new Error(`Duplicate log destination: ${path.join(options.logdir, filename)}`);
      }
    }
  } finally {
    rmSync(probe, { recursive: true });
  }
  return sources;
}

const LOG_BACKUPS = 8;

function logExists(filename) {
  try {
    if (lstatSync(filename).isFile()) return true;
    throw new Error(`Expected a regular log file at ${filename}`);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function ageLog(filename) {
  const current = logExists(filename);
  let last = 0;
  while (last < LOG_BACKUPS && logExists(`${filename}.${last + 1}`)) ++last;
  if (last === LOG_BACKUPS) {
    unlinkSync(`${filename}.${last}`);
    --last;
  }
  for (; last > 0; --last) renameSync(`${filename}.${last}`, `${filename}.${last + 1}`);
  if (current) renameSync(filename, `${filename}.1`);
}

async function launchWithLog(source, name, directory, env, signal) {
  const filename = path.join(directory, logName(name));
  const guardFile = filename + '.lock';
  try {
    signal.throwIfAborted();
    mkdirSync(directory, { recursive: true });
    const guard = openStateGuard(guardFile);
    try {
      const deadline = performance.now() + 3000;
      while (!guard.tryLock()) {
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw new Error(`Timed out waiting for ${guardFile}`);
        await setTimeout(Math.min(25, remaining), undefined, { signal });
      }
      signal.throwIfAborted();
      ageLog(filename);
      const fd = openSync(filename, 'wx');
      try {
        return watchChild(launch(source, ['inherit', 'pipe', fd], env));
      } finally {
        closeSync(fd);
      }
    } finally {
      guard.close();
    }
  } catch (error) {
    throw new Error(`Could not capture stderr at ${filename}: ${error.message}`);
  }
}

export async function openSource(source, name, { logdir, merge, verbose, verbosity }, signal) {
  if (source.file) {
    const stdout = createReadStream(source.file);
    return { stdout, status: Promise.resolve({ code: 0 }), abandon: () => stdout.destroy() };
  }
  const env = { ...process.env, HARNESS_ACTIVE: '1', HARNESS_VERSION: '4.01', TAP_VERSION: String(MAX_TAP_VERSION) };
  if (verbose) env.TEST_VERBOSE = '1';
  if (verbosity > 0) env.HARNESS_IS_VERBOSE = '1';

  if (merge) {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
      stdio: ['inherit', 'pipe', 'inherit', 'ipc'], env
    });
    const opened = watchChild(child, true);
    child.send(source, error => {
      if (error && child.connected) child.disconnect();
    });
    return opened;
  }
  if (logdir !== undefined) return launchWithLog(source, name, logdir, env, signal);
  return watchChild(launch(source, ['inherit', 'pipe', 'pipe'], env));
}

function watchChild(child, merge) {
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
