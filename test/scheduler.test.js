import { expect, test } from 'vitest';
import { makeSchedule, runSchedule } from '../src/scheduler.js';

test('claims by first match and leaves unmatched tests at the end', () => {
  expect(makeSchedule(['first', 't/one.t', 't/nested/two.t', 'unknown'], {
    seq: [{ seq: 'first' }, { par: 't/**' }, { seq: 't/one.t' }]
  })).toEqual({
    kind: 'seq', children: [
      { kind: 'seq', children: [
        { kind: 'seq', children: ['first'] },
        { kind: 'par', children: ['t/one.t', 't/nested/two.t'] },
        { kind: 'seq', children: [] }
      ] },
      'unknown'
    ]
  });
});

test('holds sequential barriers and applies one global parallel ceiling', async () => {
  const names = ['setup', 'a/1', 'b/1', 'a/2', 'b/2', 'shutdown'];
  const rules = { seq: [{ seq: 'setup' }, { par: [{ seq: 'a/**' }, { seq: 'b/**' }] }, { seq: 'shutdown' }] };
  const active = new Map();
  const finished = [];
  const run = runSchedule(makeSchedule(names, rules), 2, name => new Promise(resolve => active.set(name, () => {
    active.delete(name);
    finished.push(name);
    resolve();
  })), new AbortController().signal);
  async function step(expected, finish) {
    await new Promise(resolve => setImmediate(resolve));
    expect([...active.keys()].sort()).toEqual(expected);
    active.get(finish)();
  }
  await step(['setup'], 'setup');
  await step(['a/1', 'b/1'], 'a/1');
  await step(['a/2', 'b/1'], 'b/1');
  await step(['a/2', 'b/2'], 'a/2');
  await step(['b/2'], 'b/2');
  await step(['shutdown'], 'shutdown');
  await run;
  expect(finished.at(-1)).toBe('shutdown');
});
