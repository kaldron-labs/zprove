import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/native.c', import.meta.url));

function tool(executable, args, cwd) {
  if (process.platform === 'win32') {
    const directCli = executable === 'npm'
      ? path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
      : executable === 'pnpm' ? process.env.npm_execpath : undefined;
    if (directCli && existsSync(directCli)) {
      if (/\.[cm]?js$/i.test(directCli)) {
        return execFileSync(process.execPath, [directCli, ...args], { cwd, encoding: 'utf8', timeout: 90000 });
      }
      if (/\.exe$/i.test(directCli)) {
        return execFileSync(directCli, args, { cwd, encoding: 'utf8', timeout: 90000 });
      }
    }
    if (executable === 'pnpm' || executable === 'npm') {
      const candidates = spawnSync('where.exe', [executable], { encoding: 'utf8' }).stdout?.split(/\r?\n/) ?? [];
      executable = candidates.find(name => /\.exe$/i.test(name))
        ?? candidates.find(name => /\.(?:cmd|bat)$/i.test(name)) ?? executable;
    }
    if (/\.exe$/i.test(executable)) {
      return execFileSync(executable, args, { cwd, encoding: 'utf8', timeout: 90000 });
    }
    const command = [executable, ...args].map(value => `"${value}"`).join(' ');
    return execFileSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/v:off', '/s', '/c', `"${command}"`], {
      cwd, encoding: 'utf8', windowsVerbatimArguments: true, timeout: 90000
    });
  }
  return execFileSync(executable, args, { cwd, encoding: 'utf8', timeout: 90000 });
}

test('npm and pnpm install and execute the same packed CLI', { timeout: 180000 }, () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'zprove install '));
  try {
    tool('npm', ['pack', '--pack-destination', directory], root);
    const tarball = path.join(directory, 'zprove-0.2.0.tgz');
    const usage = path.join(directory, 'usage');
    mkdirSync(usage);
    writeFileSync(path.join(usage, 'saved.tap'), '1..1\nok 1 - replay\n');
    writeFileSync(path.join(usage, 'bad.tap'), '1..1\nnot ok 1\n');
    writeFileSync(path.join(usage, 'emit.cjs'), "console.log('1..1');console.log('ok 1 - interpreter')");
    const native = process.platform === 'win32' ? 'native.exe' : 'native';
    if (process.platform === 'win32') {
      copyFileSync(process.execPath, path.join(usage, native));
    } else tool(process.env.CC ?? 'cc', [fixture, '-o', native], usage);
    for (const manager of ['npm', 'pnpm']) {
      const install = path.join(directory, manager);
      mkdirSync(install);
      writeFileSync(path.join(install, 'package.json'), JSON.stringify({ name: 'install-probe', private: true }));
      tool(manager, manager === 'npm' ? ['install', '--no-audit', '--no-fund', tarball] : ['add', tarball], install);
      const bin = path.join(install, 'node_modules', '.bin', process.platform === 'win32' ? 'zprove.cmd' : 'zprove');
      expect(tool(bin, ['--norc', '--version'], usage).trim()).toBe('zprove 0.2.0');
      const help = tool(bin, ['--norc', '--help'], usage);
      expect(help).toMatch(/^Usage: zprove /);
      expect(tool(bin, ['--norc', '-h'], usage)).toBe(help);
      expect(tool(bin, ['--norc', 'saved.tap'], usage)).toContain('Result: PASS');
      expect(() => tool(bin, ['--norc', 'bad.tap'], usage)).toThrow();
      if (process.platform === 'win32') {
        expect(tool(bin, ['--norc', native, '::', 'emit.cjs'], usage)).toContain('Result: PASS');
        expect(tool(bin, ['--norc', '--exec', 'native.exe', 'emit.cjs'], usage)).toContain('Result: PASS');
      } else {
        expect(tool(bin, ['--norc', native], usage)).toContain('Result: PASS');
        expect(tool(bin, ['--norc', '--exec', `"${process.execPath}"`, 'emit.cjs'], usage)).toContain('Result: PASS');
      }
      const manifest = JSON.parse(readFileSync(path.join(install, 'node_modules', 'zprove', 'package.json')));
      expect(manifest.bin).toEqual({ zprove: 'bin/zprove.js' });
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
