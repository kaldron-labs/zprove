import { PassThrough } from 'node:stream';
import { afterEach, expect, test, vi } from 'vitest';
import { Display } from '../src/display.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test('spinner advances while the nested assertion count stays fixed', () => {
  vi.useFakeTimers();
  for (const name of ['NO_COLOR', 'ANSI_COLORS_DISABLED', 'HARNESS_NOTTY']) vi.stubEnv(name, undefined);
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 72 });
  let output = '';
  stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const display = new Display(['example'], { verbosity: 0, jobs: 1, utf: true, count: true, poll: 50, color: true, expand: 2 }, stdout);
  try {
    display.start('example');
    display.event('example', { type: 'subtest', raw: '# Subtest: inner', name: 'inner', depth: 1 });
    display.event('example', { type: 'plan', raw: '    1..3', count: 3, depth: 1 });
    display.event('example', { type: 'assertion', raw: '    ok 1', ok: true, depth: 1 });
    expect(output).toContain('1/3 \x1b[97m⠇');
    vi.advanceTimersByTime(50);
    expect(output).toContain('1/3 \x1b[97m⠋');
  } finally {
    display.cleanup();
  }
  expect(output).toMatch(/\x1b\[1A\x1b\[J\x1b\[\?25h$/);
});

test('parallel progress counts completed files out of the scheduled total', () => {
  vi.stubEnv('HARNESS_NOTTY', undefined);
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 80 });
  let output = '';
  stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const names = Array.from({ length: 100 }, (_, index) => `test-${index}`);
  const display = new Display(names, { verbosity: 0, jobs: 2, count: true, poll: 40, color: false }, stdout);
  try {
    display.start(names[0]);
    display.start(names[1]);
    expect(output).toContain('[000/100] ⠇');
    display.event(names[0], { type: 'assertion', ok: true, depth: 0 });
    expect(output).not.toContain('[001/100]');
    display.end(names[0], { success: true });
    expect(output).toContain('[001/100] ⠇');
    expect(output).not.toContain('===(');
  } finally {
    display.cleanup();
  }
});

test.each([[true, '⠇⠋⠙⠸⢰⢠⣄⡆'], [false, '|/-\\']])('cycles the fork spinner with utf=%s', (utf, symbols) => {
  vi.useFakeTimers();
  vi.stubEnv('HARNESS_NOTTY', undefined);
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 80 });
  let frames = '';
  stdout.setEncoding('utf8').on('data', chunk => {
    const frame = /1\/\? (.)\n$/.exec(chunk);
    if (frame) frames += frame[1];
  });
  const display = new Display(['example'], { verbosity: 0, count: true, poll: 40, utf, color: false }, stdout);
  try {
    display.start('example');
    display.event('example', { type: 'assertion', ok: true, depth: 0 });
    vi.advanceTimersByTime(39);
    expect(frames).toBe(symbols[0]);
    vi.advanceTimersByTime(symbols.length * 40 - 39);
    expect(frames).toBe(symbols + symbols[0]);
  } finally {
    display.cleanup();
  }
});

test('normalizes assertion text without altering the original event', () => {
  const stdout = new PassThrough();
  let output = '';
  stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const display = new Display(['example'], { verbosity: 1, jobs: 1, normalize: true, expand: 0 }, stdout);
  display.start('example');
  const event = { type: 'assertion', raw: 'not ok   - check # todo  later', description: '- check',
    number: 1, actualOk: false, ok: true, directive: 'TODO', reason: 'later', depth: 0 };
  display.event('example', event);
  display.end('example', { success: true });
  expect(output).toContain('not ok 1 - check # TODO later\n');
  expect(event.raw).toBe('not ok   - check # todo  later');
});

test.each([
  [80, {}, 'ZuInspectTest ........ ', 'ZuInvokeSwitchTest ... '],
  [120, {}, 'ZuInspectTest ........ ', 'ZuInvokeSwitchTest ... '],
  [30, {}, 'ZuInspectTest ... ', 'ZuInvokeSw... ... '],
  [80, { count: false }, 'ZuInspectTest ........... ', 'ZuInvokeSwitchTest ...... '],
  [80, { expand: 1 }, 'ZuInspectTest ' + '.'.repeat(53) + ' ', 'ZuInvokeSwitchTest ' + '.'.repeat(48) + ' '],
  [80, { width: 40 }, 'ZuInspectTest ' + '.'.repeat(13) + ' ', 'ZuInvokeSwitchTest ' + '.'.repeat(8) + ' '],
])('matches fork alignment at %i terminal columns with %j', (columns, options, short, long) => {
  vi.stubEnv('HARNESS_NOTTY', undefined);
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns });
  const display = new Display(['ZuInspectTest', 'ZuInvokeSwitchTest'], { count: true, verbosity: 0, color: false, ...options }, stdout);
  try {
    expect(display.prefix('ZuInspectTest')).toBe(short);
    expect(display.prefix('ZuInvokeSwitchTest')).toBe(long);
  } finally {
    display.cleanup();
  }
});

test('uses the fork colors for time digits, the ms suffix, and summary colors', () => {
  for (const name of ['NO_COLOR', 'ANSI_COLORS_DISABLED', 'HARNESS_NOTTY']) vi.stubEnv(name, undefined);
  vi.stubEnv('HARNESS_SUMMARY_COLOR_SUCCESS', 'bright_cyan');
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 80 });
  let output = '';
  stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const display = new Display(['example'], { verbosity: 0 }, stdout);
  const verdict = { success: true, count: 1, bailout: null, errors: [], failed: [], todoPassed: [] };
  expect(display.time(0.3)).toBe('\x1b[33m<1\x1b[39m\x1b[33m\x1b[2mms\x1b[22m\x1b[39m');
  display.finish([{ name: 'example', verdict }]);
  expect(output).toContain('\x1b[96mAll tests successful.\x1b[39m');
  expect(output).toContain('\x1b[37m\x1b[2mFiles=');
  expect(output).toContain('\x1b[37m1\x1b[39m');
  expect(output).toContain('Result: \x1b[96mPASS\x1b[39m');
});
