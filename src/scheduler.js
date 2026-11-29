import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

function patternFor(glob) {
  let regex = '';
  let braces = 0;
  const literal = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === '*' && glob[i + 1] === '*') {
      regex += '.*';
      i++;
    } else if (char === '*') regex += '[^/]*';
    else if (char === '?') regex += '[^/]';
    else if (char === '{') {
      regex += '(?:';
      braces++;
    } else if (char === '}' && braces) {
      regex += ')';
      braces--;
    } else if (char === ',' && braces) regex += '|';
    else if (char === '\\' && i + 1 < glob.length) regex += literal(glob[++i]);
    else regex += literal(char);
  }
  return new RegExp(`^${regex}$`);
}

export function loadRules(cli, env = process.env) {
  if (cli.length) return { seq: cli.map(rule => {
    const pair = /^(seq|par)=(.*)$/.exec(rule);
    if (!pair) throw new Error(`Invalid scheduling rule: ${rule}`);
    return { [pair[1]]: pair[2] };
  }) };
  for (const name of env.HARNESS_RULESFILE !== undefined ? [env.HARNESS_RULESFILE] : ['testrules.yml', 't/testrules.yml']) {
    try {
      const source = readFileSync(name, 'utf8');
      // The fork's YAML subset treats bare glob scalars as strings.
      return parse(source.replace(/^(\s*(?:-\s*)?(?:(?:seq|par):\s*)?)(\*\*[^#\r\n]*?)(\s*(?:#.*)?)$/gm,
        (_, prefix, glob, tail) => prefix + JSON.stringify(glob) + tail));
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    }
  }
  return { par: '**' };
}

export function makeSchedule(names, rule) {
  const remaining = new Set(names);
  function expand(node) {
    const keys = Object.keys(node ?? {});
    const [kind] = keys;
    if (keys.length !== 1 || !['seq', 'par'].includes(kind)) {
      throw new Error('A scheduling rule must contain exactly one seq or par key');
    }
    const values = Array.isArray(node[kind]) ? node[kind] : [node[kind]];
    const children = [];
    for (const value of values) {
      if (typeof value !== 'string') {
        children.push(expand(value));
        continue;
      }
      const matcher = patternFor(value);
      for (const name of remaining) {
        const candidate = process.platform === 'win32' ? name.replaceAll('\\', '/') : name;
        if (matcher.test(candidate)) {
          children.push(name);
          remaining.delete(name);
        }
      }
    }
    return { kind, children };
  }
  return { kind: 'seq', children: [expand(rule), ...remaining] };
}

export async function runSchedule(schedule, jobs, execute, signal) {
  let active = 0;
  const waiting = [];
  async function visit(node) {
    if (signal.aborted) return;
    if (typeof node !== 'string') {
      if (node.kind === 'par') await Promise.all(node.children.map(visit));
      else for (const child of node.children) await visit(child);
      return;
    }
    if (active >= jobs) await new Promise(resolve => waiting.push(resolve));
    else active++;
    try {
      if (!signal.aborted) await execute(node);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  }
  await visit(schedule);
}
