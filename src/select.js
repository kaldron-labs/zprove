import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

function stat(name) {
  try {
    return statSync(name);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

export function selectFiles(input, fromHistory, options) {
  let names = input.filter(name => name !== '-');
  if (names.length !== input.length) names.push(...readFileSync(0, 'utf8').split(/\r?\n/).filter(Boolean));
  if (!input.length && !options.selectsHistory) {
    const directory = options.recurse ? '.' : 't';
    if (!stat(directory)?.isDirectory()) throw new Error(`No tests named and '${directory}' directory not found`);
    names = [directory];
  }

  const picked = [...fromHistory];
  const extensions = options.extensions.length ? options.extensions : ['.t'];
  function discover(directory, prefix) {
    const entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name !== b.name ? 1 : 0);
    for (const entry of entries) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (options.recurse) discover(name, name);
      } else if (extensions.some(ext => name.endsWith(ext)) && stat(name)?.isFile()) {
        picked.push(name);
      }
    }
  }
  for (const name of names) {
    if (stat(name)?.isDirectory()) discover(name, name === '.' ? '' : name.replace(/[/\\]+$/, ''));
    else picked.push(name);
  }
  const unique = [...new Set(picked)];
  if (options.shuffle) for (let index = unique.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [unique[index], unique[other]] = [unique[other], unique[index]];
  }
  if (options.reverse) unique.reverse();
  return unique;
}
