import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { openArchive } from './archive.js';
import { Display } from './display.js';
import { help } from './help.js';
import { captureSources } from './process.js';
import { run } from './run.js';
import { loadRules, makeSchedule } from './scheduler.js';
import { selectFiles } from './select.js';
import { historySelection, readHistory, saveHistory } from './state.js';
import { MAX_TAP_VERSION } from './tap-parser.js';

const flags = {
  verbose: 'v', failures: 'f', comments: 'o', shuffle: 's', color: 'c', colour: '',
  count: '', utf: '', x: 'x', dry: 'D', recurse: 'r', reverse: '', parse: 'p',
  quiet: 'q', QUIET: 'Q', merge: 'm', directives: '', normalize: '', timer: '',
  'ignore-exit': '', trap: '', help: 'h', '?': '?', version: 'V'
};
const values = { exec: 'e', archive: 'a', jobs: 'j', logdir: 'l', ext: '', state: '', statefile: '', rules: '',
  tapversion: '', expand: '', poll: '', width: '', formatter: '' };
const repeat = new Set(['ext', 'state', 'rules']);
const negations = new Set(['color', 'colour', 'count', 'utf']);
const options = Object.fromEntries([
  ...Object.entries(flags).map(([name, short]) => [name, { type: 'boolean', ...(short && { short }) }]),
  ...Object.entries(values).map(([name, short]) => [name, { type: 'string', multiple: repeat.has(name), ...(short && { short }) }]),
  ...[...negations].flatMap(name => ['no', 'no-'].map(prefix => [prefix + name, { type: 'boolean' }]))
]);

export function words(text) {
  const tokens = [];
  let word = '';
  let present = false;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote && char === quote) quote = null;
    else if (!quote && (char === '"' || char === "'")) {
      quote = char;
      present = true;
    } else if (char === '\\' && quote !== "'" && /[\s"'\\]/.test(text[i + 1] ?? '')) {
      word += text[++i];
      present = true;
    } else if (!quote && /\s/.test(char)) {
      if (present) tokens.push(word);
      word = '';
      present = false;
    } else {
      word += char;
      present = true;
    }
  }
  if (quote) throw new Error('Unclosed quote in options');
  if (present) tokens.push(word);
  return tokens;
}

function readRc(name) {
  try {
    return readFileSync(name, 'utf8').split(/\r?\n/).flatMap(line => {
      const tokens = line.match(/'[^']*'|"[^"]*"|#.*|\S+/g) ?? [];
      return tokens.filter(token => !token.startsWith('#')).map(token => token.replace(/^(['"])(.*)\1$/, '$2'));
    });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export function parseOptions(argv, env = process.env) {
  const separator = argv.indexOf('::');
  const testArgs = separator < 0 ? [] : argv.slice(separator + 1);
  const args = separator < 0 ? argv : argv.slice(0, separator);
  let rc = process.platform === 'win32' ? ['_proverc'] : [path.join(homedir(), '.proverc'), '.proverc'];
  const cli = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') {
      cli.push(...args.slice(index));
      break;
    }
    if (arg === '--norc') rc = [];
    else if (arg === '--rc') {
      if (index + 1 === args.length) throw new Error('Missing argument to --rc');
      rc.push(args[++index]);
    } else if (arg.startsWith('--rc=')) rc.push(arg.slice(5));
    else cli.push(arg);
  }
  const fromEnvironment = {};
  for (const token of (env.HARNESS_OPTIONS ?? '').split(/:(?=[acfj]|$)/).filter(Boolean)) {
    if (/^j\d*$/.test(token)) fromEnvironment.jobs = token.slice(1) || '9';
    else if (token === 'c') fromEnvironment.color = true;
    else if (token.startsWith('a') && token.length > 1) fromEnvironment.archive = token.slice(1);
    else throw new Error(`Unknown HARNESS_OPTIONS item: ${token}`);
  }
  const config = {
    timer: Boolean(env.HARNESS_TIMER && env.HARNESS_TIMER !== '0'),
    ignoreExit: Boolean(env.HARNESS_IGNORE_EXIT && env.HARNESS_IGNORE_EXIT !== '0'),
    color: env.HARNESS_COLOR && env.HARNESS_COLOR !== '0' ? true : undefined,
    ...fromEnvironment
  };
  const { tokens, positionals } = parseArgs({ args: [...rc.flatMap(readRc), ...cli], options, allowPositionals: true, tokens: true });
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    let { name, value } = token;
    const positive = name.replace(/^no-?/, '');
    if (name !== positive && negations.has(positive)) {
      name = positive;
      value = false;
    }
    if (name === 'colour') name = 'color';
    if (name === 'x') {
      name = 'expand';
      value = '1';
    }
    if (name === '?') name = 'help';
    if (name === 'ignore-exit') name = 'ignoreExit';
    if (repeat.has(name)) (config[name] ??= []).push(value);
    else config[name] = value ?? true;
  }
  for (const [name, minimum, fallback] of [['jobs', 1, 1], ['poll', 1, 100], ['width', 0, undefined],
    ['expand', 1, 0], ['tapversion', 12, 12]]) {
    if (config[name] === undefined) config[name] = fallback;
    else if (!/^\d+$/.test(config[name]) || Number(config[name]) < minimum || !Number.isSafeInteger(Number(config[name]))) {
      throw new Error(`--${name} expects an integer of at least ${minimum}`);
    } else config[name] = Number(config[name]);
  }
  if (config.tapversion > MAX_TAP_VERSION) throw new Error('--tapversion expects 12, 13 or 14');
  if (config.formatter !== undefined && !['TAP::Formatter::Console', 'TAP::Formatter::File'].includes(config.formatter)) {
    throw new Error('--formatter expects TAP::Formatter::Console or TAP::Formatter::File');
  }
  if ([config.verbose, config.quiet, config.QUIET].filter(Boolean).length > 1) {
    throw new Error('Only one of --verbose, --quiet or --QUIET should be specified');
  }
  if (config.logdir !== undefined) {
    if (config.merge) throw new Error('--merge cannot be used with --logdir');
    config.logdir = path.resolve(config.logdir);
  }
  const verbosity = config.verbose ? 1 : config.QUIET ? -2 : config.quiet ? -1 : Number(env.HARNESS_VERBOSE) || Number(Boolean(env.HARNESS_VERBOSE));
  return {
    ...config, count: config.count ?? true, positionals, testArgs, verbosity,
    exec: config.exec === undefined ? undefined : words(config.exec),
    extensions: (config.ext ?? []).map(ext => ext.startsWith('.') ? ext : '.' + ext),
    state: config.state ?? [], rules: config.rules ?? []
  };
}

export async function main(argv) {
  const options = parseOptions(argv);
  if (options.version) {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(`zprove ${version}`);
    return 0;
  }
  if (options.help) {
    process.stdout.write(help);
    return 0;
  }
  const statefile = options.statefile ?? (process.platform === 'win32' ? '_prove' : '.prove');
  const requested = historySelection(readHistory(statefile), options.state);
  options.selectsHistory = requested.selectsHistory;
  const names = selectFiles(options.positionals, requested.names, options);
  if (options.dry) {
    for (const name of names) console.log(name);
    return 0;
  }
  const schedule = makeSchedule(names, loadRules(options.rules));
  const sources = options.logdir === undefined ? undefined : captureSources(names, options);
  const archive = openArchive(options.archive);
  const display = new Display(names, options);
  try {
    const { observations, interruption } = await run(schedule, options, display, archive, sources);
    if (interruption?.type === 'interrupt' && !options.trap) return 130;
    display.finish(observations, interruption);
    if (requested.save) await saveHistory(statefile, observations);
    if (interruption?.type === 'bailout') {
      console.error('FAILED--Further testing stopped' + (interruption.reason ? ': ' + interruption.reason : '.'));
      return 1;
    }
    if (interruption) return 0;
    if (archive) {
      const destination = await archive.finish(names, observations);
      if (!options.QUIET) console.log(`\nTAP Archive created at ${destination}`);
    }
    return observations.every(({ verdict }) => verdict.success) ? 0 : 1;
  } finally {
    display.cleanup();
    archive?.cleanup();
  }
}
