import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';

switch (process.argv[2]) {
  case 'merge':
    writeSync(1, '1..3\nok 1 - stdout\n');
    writeSync(2, 'ok 2 - stderr\n');
    writeSync(1, 'ok 3 - final\n');
    break;
  case 'barrier':
    process.stdin.resume();
    writeSync(1, '1..2\nok 1 - before release\n');
    if (process.argv[3]) writeFileSync(process.argv[3], 'ready');
    else writeSync(2, 'Emitter ready\n');
    await once(process.stdin, 'data');
    process.stdin.pause();
    writeSync(1, 'ok 2 - after release\n');
    break;
  case 'diagnostic': {
    const name = path.basename(process.argv[1], '.mjs');
    const payload = process.argv[3] ?? name;
    writeSync(2, payload + '\n');
    if (process.argv[4] === 'subprocess') {
      const child = spawnSync(process.execPath, ['-e', "process.stderr.write('descendant\\n')"], { stdio: 'inherit' });
      if (child.status !== 0) throw new Error('Diagnostic subprocess failed');
    }
    if (process.argv[4] === 'barrier') {
      process.stdin.resume();
      writeFileSync(process.argv[5], 'ready');
      await once(process.stdin, 'data');
      process.stdin.pause();
      writeSync(2, 'after release\n');
    }
    console.log(`1..1\n${name === 'fail' ? 'not ok' : 'ok'} 1 - ${name}`);
    break;
  }
  case 'environment': {
    const keys = ['HARNESS_ACTIVE', 'HARNESS_VERSION', 'TAP_VERSION', 'TEST_VERBOSE', 'HARNESS_IS_VERBOSE'];
    console.log('1..1\nok 1 - ' + JSON.stringify(keys.map(key => process.env[key] ?? null)));
    break;
  }
  case 'exit':
    console.log('1..1\nok 1');
    process.exitCode = Number(process.argv[3]);
    break;
  default:
    console.log('1..1\nok 1 - ' + JSON.stringify(process.argv.slice(2)));
}
