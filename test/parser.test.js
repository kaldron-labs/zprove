import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { TapParser } from '../src/tap-parser.js';

const cases = JSON.parse(readFileSync(new URL('./fixtures/tap-cases.json', import.meta.url), 'utf8'));

describe('fork TAP verdicts', () => {
  for (const [name, { tap, success }] of Object.entries(cases)) {
    test(name, () => {
      const buffer = Buffer.from(tap.replaceAll('\n', '\r\n'));
      const parser = new TapParser();
      for (const byte of buffer) parser.write(Buffer.of(byte));
      expect(parser.finish().success).toBe(success);
    });
  }
});

test('reports nested assertions before their enclosing result', () => {
  const events = [];
  const parser = new TapParser({ onEvent: event => events.push(event) });
  parser.write(Buffer.from('# Subtest: child\n    1..1\n    ok 1\n'));
  expect(events.at(-1)).toMatchObject({ depth: 1, type: 'assertion' });
  parser.write(Buffer.from('ok 1 - child\n1..1\n'));
  expect(parser.finish().count).toBe(1);
});

test('uses the final ignore_exit pragma without masking TAP errors', () => {
  const parser = new TapParser({ ignoreExit: true });
  parser.write(Buffer.from('TAP version 13\npragma -ignore_exit\n1..1\nok 1\n'));
  expect(parser.finish({ code: 7 }).success).toBe(false);
  const failing = new TapParser();
  failing.write(Buffer.from('TAP version 13\npragma +ignore_exit\n1..1\nnot ok 1\n'));
  expect(failing.finish({ code: 7 })).toMatchObject({ processFailed: false, success: false });
});
