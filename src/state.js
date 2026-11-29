import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { parse, stringify } from 'yaml';

function fileStat(name) {
  try {
    return statSync(name);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

export function readHistory(file) {
  if (!fileStat(file)?.isFile()) return { version: 1, generation: 0, tests: {} };
  const state = parse(readFileSync(file, 'utf8'));
  if (state?.version !== 1 || !state.tests || Array.isArray(state.tests)) {
    throw new Error(`Unsupported history format in ${file}`);
  }
  for (const [name, record] of Object.entries(state.tests)) {
    const stat = fileStat(name);
    if (stat) record.mtime = Math.floor(stat.mtimeMs / 1000);
    else delete state.tests[name];
  }
  return state;
}

const selections = {
  last: [record => record.seq, (record, history) => record.gen >= history.generation],
  failed: [record => -record.last_result, record => Boolean(record.last_result)],
  passed: [null, record => !record.last_result],
  all: [],
  todo: [record => -record.last_todo, record => Boolean(record.last_todo)],
  hot: [record => -record.last_fail_time, record => record.last_fail_time != null],
  slow: [record => -record.elapsed],
  fast: [record => record.elapsed],
  new: [record => -record.mtime],
  old: [record => record.mtime],
  fresh: [null, (record, history) => record.mtime >= history.last_run_time]
};

export function historySelection(history, switches) {
  const names = [];
  let save = false;
  let selectsHistory = false;
  const tokens = switches.flatMap(item => item.split(',')).flatMap(item => item === 'adrian' ? ['hot', 'all', 'save'] : [item]);
  for (const item of tokens) {
    const [key, limit] = item.split(':', 2);
    if (key === 'save') {
      save = true;
      continue;
    }
    if (!Object.hasOwn(selections, key)) throw new Error(`Illegal state option: ${key}`);
    if (limit !== undefined && !/^\d+$/.test(limit)) throw new Error(`Invalid limit for --state=${item}`);
    selectsHistory = true;
    const [score, matches = () => true] = selections[key];
    const entries = Object.entries(history.tests).filter(([name, record]) => fileStat(name)?.isFile() && matches(record, history));
    if (score) entries.sort(([, a], [, b]) => (score(a) ?? 0) - (score(b) ?? 0));
    names.push(...entries.slice(0, Number(limit) || entries.length).map(([name]) => name));
  }
  return { names, save, selectsHistory };
}

const require = createRequire(import.meta.url);

function nativeLocking() {
  const platform = `${process.platform}-${process.arch}`;
  try {
    return require(`@koromix/koffi-${platform}`);
  } catch (error) {
    throw new Error(`Could not load the state locking binding for ${platform}: ${error.message}`);
  }
}

function unixGuard(file) {
  const koffi = nativeLocking();
  const libc = koffi.load(null);
  const flock = libc.func('int flock(int fd, int operation)');
  const fd = openSync(file, 'a+');
  return {
    tryLock() {
      if (flock(fd, 2 | 4) === 0) return true;
      const error = koffi.errno();
      if (error === 11 || error === 35 || error === 4) return false;
      throw new Error(`flock failed for ${file} (errno ${error})`);
    },
    close: () => closeSync(fd)
  };
}

function windowsGuard(file) {
  const kernel = nativeLocking().load('kernel32.dll');
  const createFile = kernel.func('intptr_t __stdcall CreateFileW(str16 name, uint32_t access, uint32_t share, void *security, uint32_t mode, uint32_t attributes, void *templateFile)');
  const lockFile = kernel.func('int __stdcall LockFileEx(intptr_t file, uint32_t flags, uint32_t reserved, uint32_t low, uint32_t high, void *overlapped)');
  const lastError = kernel.func('uint32_t __stdcall GetLastError()');
  const closeHandle = kernel.func('int __stdcall CloseHandle(intptr_t handle)');
  const handle = createFile(path.toNamespacedPath(file), 0xc0000000, 3, null, 4, 0x80, null);
  if (handle === -1 || handle === -1n) throw new Error(`Could not open ${file} (Windows error ${lastError()})`);
  const size = process.arch === 'ia32' ? 4 : 8;
  const overlapped = Buffer.alloc(size * 3 + 8);
  overlapped.writeUInt32LE(64, size * 2);
  return {
    tryLock() {
      if (lockFile(handle, 1 | 2, 0, 1, 0, overlapped)) return true;
      const error = lastError();
      if (error === 33) return false;
      throw new Error(`LockFileEx failed for ${file} (Windows error ${error})`);
    },
    close: () => closeHandle(handle)
  };
}

function pidRecord(file, pid) {
  const fd = openSync(file, pid === undefined ? 'r' : 'r+');
  try {
    if (pid !== undefined) {
      writeSync(fd, Buffer.from(String(pid).padEnd(64)), 0, 64, 0);
      return;
    }
    const bytes = Buffer.alloc(64);
    const length = readSync(fd, bytes, 0, bytes.length, 0);
    const value = bytes.toString('ascii', 0, length).trim();
    return /^\d+$/.test(value) && Number(value) > 0 ? `PID ${value}` : 'PID unavailable';
  } finally {
    closeSync(fd);
  }
}

export function openStateGuard(file) {
  return process.platform === 'win32' ? windowsGuard(file) : unixGuard(file);
}

export async function saveHistory(file, observations) {
  const guardFile = path.resolve(file) + '.lock';
  const guard = openStateGuard(guardFile);
  try {
    const deadline = performance.now() + 3000;
    while (!guard.tryLock()) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new Error(`State lock held: ${guardFile} (${pidRecord(guardFile)})`);
      await setTimeout(Math.min(25, remaining));
    }
    pidRecord(guardFile, process.pid);
    const history = readHistory(file);
    history.generation++;
    let seq = Object.values(history.tests).reduce((max, record) => Math.max(max, record.seq ?? 0), 0);
    for (const { name, started, ended, verdict } of observations) {
      if (!Object.hasOwn(history.tests, name)) Object.defineProperty(history.tests, name, {
        value: {}, enumerable: true, configurable: true, writable: true
      });
      const record = history.tests[name];
      const score = verdict.failed.length + Number(verdict.hasProblems);
      Object.assign(record, {
        gen: history.generation, seq: ++seq, last_result: score,
        last_run_time: ended, elapsed: (ended ?? 0) - started, last_todo: verdict.todo.length
      });
      const outcome = score ? 'fail' : 'pass';
      const count = score ? 'total_failures' : 'total_passes';
      record[count] = (record[count] ?? 0) + 1;
      record[`last_${outcome}_time`] = ended;
    }
    history.last_run_time = Date.now() / 1000;
    const temporary = path.resolve(file) + '.' + randomUUID();
    try {
      const body = stringify(history, { sortMapEntries: true, lineWidth: 0, nullStr: '~' });
      writeFileSync(temporary, `---\n${body}...\n`, { flag: 'wx' });
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
  } finally {
    guard.close();
  }
}
