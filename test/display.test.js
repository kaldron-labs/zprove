import { PassThrough } from 'node:stream';
import { afterEach, expect, test, vi } from 'vitest';
import { Display } from '../src/display.js';

afterEach(() => vi.useRealTimers());

test('spinner advances while the nested assertion count stays fixed', () => {
  vi.useFakeTimers();
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 72 });
  let output = '';
  stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const display = new Display(['example'], { verbosity: 0, jobs: 1, utf: true, count: true, poll: 50, color: true, expand: 2 }, stdout);
  try {
    display.start('example');
    display.event('example', { type: 'subtest', raw: '# Subtest: inner', name: 'inner', depth: 1 });
    display.event('example', { type: 'plan', raw: '    1..3', count: 3, depth: 1 });
    display.event('example', { type: 'assertion', raw: '    ok 1', ok: true, depth: 1 });
    expect(output).toContain('inner ⠇ 1/3');
    vi.advanceTimersByTime(50);
    expect(output).toContain('inner ⠋ 1/3');
    expect(output).toContain('\x1b[36m');
  } finally {
    display.cleanup();
  }
  expect(output).toMatch(/\x1b\[2A\x1b\[J$/);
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
  expect(output).toContain('not ok 1 - check # TODO later\n');
  expect(event.raw).toBe('not ok   - check # todo  later');
});
