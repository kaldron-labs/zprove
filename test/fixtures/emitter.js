import { once } from 'node:events';
import { writeSync } from 'node:fs';

switch (process.argv[2]) {
  case 'merge':
    writeSync(1, '1..3\nok 1 - stdout\n');
    writeSync(2, 'ok 2 - stderr\n');
    writeSync(1, 'ok 3 - final\n');
    break;
  case 'barrier':
    process.stdin.resume();
    writeSync(1, '1..2\nok 1 - before release\n');
    await once(process.stdin, 'data');
    process.stdin.pause();
    writeSync(1, 'ok 2 - after release\n');
    break;
  case 'exit':
    console.log('1..1\nok 1');
    process.exitCode = Number(process.argv[3]);
    break;
  default:
    console.log('1..1\nok 1 - ' + JSON.stringify(process.argv.slice(2)));
}
