import { StringDecoder } from 'node:string_decoder';

export const MAX_TAP_VERSION = 14;

function counters() {
  return { count: 0, plan: null, failed: [], todo: [], todoPassed: [], skipped: [], problems: [] };
}

export class TapParser {
  constructor({ tapversion = 12, ignoreExit = false, onEvent = () => {} } = {}) {
    this.version = tapversion;
    this.pragmas = new Set(ignoreExit ? ['ignore_exit'] : []);
    this.onEvent = onEvent;
    this.decoder = new StringDecoder('utf8');
    this.pending = '';
    this.top = counters();
    this.nested = [];
    this.errors = [];
    this.lineNumber = 0;
    this.yaml = null;
    this.bailout = null;
    this.plannedTodo = new Set();
  }

  write(chunk) {
    this.pending += this.decoder.write(chunk);
    let end;
    while (this.bailout === null && (end = this.pending.indexOf('\n')) >= 0) {
      const line = this.pending.slice(0, end);
      this.pending = this.pending.slice(end + 1);
      this.readLine(line.replace(/\r$/, ''));
    }
  }

  readLine(raw) {
    const indent = raw.match(/^[ \t]*/)[0].replaceAll('\t', '    ').length;
    const line = raw.trimStart();
    const first = this.lineNumber++ === 0;
    if (this.yaml !== null) {
      if (/^\.\.\.(?:\s|$)/.test(line) && indent === this.yaml) {
        this.yaml = null;
        this.onEvent({ type: 'yaml', raw, depth: this.nested.length });
        return;
      }
      if (indent >= this.yaml || !line) {
        this.onEvent({ type: 'yaml', raw, depth: this.nested.length });
        return;
      }
      this.errors.push('Missing YAML terminator');
      this.yaml = null;
    }
    if (this.version >= 13 && indent && /^---(?:\s|$)/.test(line)) {
      this.yaml = indent;
      this.onEvent({ type: 'yaml', raw, depth: this.nested.length });
      return;
    }

    const bailout = /^Bail out!\s*(.*)$/i.exec(line);
    if (bailout) {
      this.bailout = bailout[1];
      this.onEvent({ type: 'bailout', raw, reason: this.bailout, depth: 0 });
      return;
    }

    if (!line) {
      this.onEvent({ type: 'blank', raw, depth: this.nested.length });
      return;
    }
    while (this.nested.length && indent <= this.nested.at(-1).indent) {
      this.closeNested();
    }
    const frame = this.nested.at(-1);
    const stats = frame?.stats ?? this.top;
    const depth = this.nested.length;
    const event = { raw, depth };

    const subtest = /^# Subtest:\s*(.*)$/i.exec(line);
    if (subtest && (!indent || frame)) {
      this.nested.push({ indent, name: subtest[1], stats: counters() });
      this.onEvent({ ...event, depth: depth + 1, type: 'subtest', name: subtest[1] });
      return;
    }
    if (!indent || frame) {
      if (line.startsWith('#')) {
        this.onEvent({ ...event, type: 'comment' });
        return;
      }
      const version = /^TAP version (\d+)\s*$/i.exec(line);
      if (version && !depth) {
        const declared = Number(version[1]);
        if (!first) this.errors.push('If TAP version is present it must be the first line of output');
        else if (declared < 13 || declared > MAX_TAP_VERSION) this.errors.push(`Unsupported TAP version ${declared}`);
        else this.version = declared;
        this.onEvent({ ...event, type: 'version', version: declared });
        return;
      }
      const pragma = /^pragma\s+([+-]\w+(?:\s*,\s*[+-]\w+)*)\s*$/i.exec(line);
      if (pragma && this.version >= 13) {
        if (!depth) {
          for (const item of pragma[1].split(/\s*,\s*/)) {
            if (item.startsWith('+')) this.pragmas.add(item.slice(1));
            else this.pragmas.delete(item.slice(1));
          }
        }
        this.onEvent({ ...event, type: 'pragma' });
        return;
      }
      const plan = /^1\.\.(\d+)\s*(?:(?:#\s*skip\b\s*(.*))|(?:todo\s+([\d\s]+)))?$/i.exec(line);
      if (plan && (!plan[3] || this.version === 12)) {
        if (stats.plan !== null) (depth ? stats.problems : this.errors).push('More than one plan found in TAP output');
        else {
          stats.plan = Number(plan[1]);
          stats.tail = stats.count > 0;
          if (stats.plan === 0 || plan[2] !== undefined) stats.skipAll = plan[2] || '(no reason given)';
          if (!depth && plan[3]) this.plannedTodo = new Set(plan[3].trim().split(/\s+/).map(Number));
        }
        this.onEvent({ ...event, type: 'plan', count: stats.plan, reason: stats.skipAll });
        return;
      }
      const assertion = /^(not ok|ok)(?=$|\s)(?:\s+(\d+)(?=$|\s))?\s*(.*)$/.exec(line);
      if (assertion) {
        const expected = ++stats.count;
        const number = assertion[2] === undefined ? expected : Number(assertion[2]);
        if (number !== expected) (depth ? stats.problems : this.errors).push(`Tests out of sequence.  Found (${number}) but expected (${expected})`);
        if (stats.tail) (depth ? stats.problems : this.errors).push(`Plan (1..${stats.plan}) must be at the beginning or end of the TAP output`);
        const suffix = /^((?:[^\\#]|\\.)*)#\s*(TODO|SKIP)\b\s*(.*)$/i.exec(assertion[3]);
        const todo = suffix?.[2].toUpperCase() === 'TODO' || (!depth && this.plannedTodo.has(number));
        const skip = suffix?.[2].toUpperCase() === 'SKIP';
        const actualOk = assertion[1] === 'ok';
        if (todo) {
          stats.todo.push(number);
          if (actualOk) stats.todoPassed.push(number);
        }
        if (skip) stats.skipped.push(number);
        const ok = (stats.plan === null || expected <= stats.plan) && (actualOk || todo);
        if (!ok) stats.failed.push(number);
        this.onEvent({ ...event, type: 'assertion', number, ok, actualOk, todo, skip, description: (suffix?.[1] ?? assertion[3]).trim(), directive: todo ? 'TODO' : skip ? 'SKIP' : undefined, reason: suffix?.[3].trim() });
        return;
      }
    }
    if (this.pragmas.has('strict')) this.errors.push(`Unknown TAP token: "${raw}"`);
    this.onEvent({ ...event, type: 'unknown' });
  }

  closeNested() {
    const { name, stats } = this.nested.pop();
    if (stats.plan !== null && stats.count !== stats.plan) {
      stats.problems.push(`Bad plan in subtest ${name}.  You planned ${stats.plan} tests but ran ${stats.count}.`);
    }
    this.onEvent({ type: 'subtest-end', name, depth: this.nested.length + 1, ...stats });
  }

  finish({ code = 0, signal = null, launchError = null } = {}) {
    this.pending += this.decoder.end();
    if (this.pending && this.bailout === null) this.readLine(this.pending.replace(/\r$/, ''));
    this.pending = '';
    while (this.nested.length) this.closeNested();
    const { top } = this;
    if (this.bailout === null && !launchError) {
      if (this.yaml !== null) this.errors.push('Missing YAML terminator');
      if (top.plan === null) this.errors.push('No plan found in TAP output');
      else if (top.count !== top.plan) this.errors.push(`Bad plan.  You planned ${top.plan} tests but ran ${top.count}.`);
    }
    const processFailed = !this.pragmas.has('ignore_exit') && Boolean(code || signal);
    const hasProblems = Boolean(top.failed.length || this.errors.length || processFailed || launchError);
    return { ...top, errors: this.errors, bailout: this.bailout, code, signal, launchError, processFailed,
      hasProblems, success: !top.failed.length && !this.errors.length && !processFailed && !launchError && this.bailout === null };
  }
}
