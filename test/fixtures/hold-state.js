import { closeSync, openSync, writeSync } from 'node:fs';
import { openStateGuard } from '../../src/state.js';

const guardfile = process.argv[2];
const guard = openStateGuard(guardfile);
if (!guard.tryLock()) throw new Error('Failed to acquire test guard');
const fd = openSync(guardfile, 'r+');
try {
  writeSync(fd, Buffer.from(String(process.pid).padEnd(64)), 0, 64, 0);
} finally {
  closeSync(fd);
}
process.send('locked');
process.on('disconnect', () => guard.close());
