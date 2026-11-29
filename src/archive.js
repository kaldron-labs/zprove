import { closeSync, createReadStream, createWriteStream, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import tarStream from 'tar-stream';
import { stringify } from 'yaml';

export function openArchive(destination) {
  if (!destination) return null;
  const output = path.resolve(destination);
  const isDirectory = statSync(output, { throwIfNoEntry: false })?.isDirectory() ?? false;
  const compressed = /\.(?:tgz|tar\.gz)$/.test(output);
  if (!isDirectory && !compressed && !output.endsWith('.tar')) throw new Error('Archive is not a known format type!');
  const root = isDirectory ? output : mkdtempSync(path.join(tmpdir(), 'zprove-archive-'));
  const started = Math.floor(Date.now() / 1000);

  function guardedPath(relative) {
    let target = root;
    const parts = relative.split(path.sep);
    for (const [index, part] of parts.entries()) {
      target = path.join(target, part);
      if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
        throw new Error(`Archive path traverses a symbolic link: ${target}`);
      }
      if (index < parts.length - 1 && !statSync(target, { throwIfNoEntry: false })?.isDirectory()) mkdirSync(target);
    }
    return target;
  }
  return {
    open(name) {
      const relative = path.normalize(name.slice(path.parse(name).root.length));
      if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
        throw new Error(`Archive member escapes destination: ${name}`);
      }
      const fd = openSync(guardedPath(relative), 'w');
      return {
        write(chunk) {
          let offset = 0;
          while (offset < chunk.length) offset += writeSync(fd, chunk, offset);
        },
        close: () => closeSync(fd)
      };
    },
    async finish(names, observations) {
      const byName = new Map(observations.map(entry => [entry.name, entry]));
      const metadata = {
        file_order: names,
        file_attributes: names.map(name => ({
          description: name, start_time: byName.get(name)?.started, end_time: byName.get(name)?.ended
        })),
        start_time: started, stop_time: Math.floor(Date.now() / 1000)
      };
      const fd = openSync(guardedPath('meta.yml'), 'w');
      if (isDirectory) {
        // Archive 0.18 treats a successfully opened directory metadata file as best effort.
        try { writeSync(fd, '---\n' + stringify(metadata)); } catch {}
        try { closeSync(fd); } catch {}
      } else {
        try { writeSync(fd, '---\n' + stringify(metadata)); } finally { closeSync(fd); }
        const members = readdirSync(root, { recursive: true, withFileTypes: true })
          .filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name))
          .sort();
        const tar = tarStream.pack();
        const target = createWriteStream(output);
        const written = compressed ? pipeline(tar, createGzip(), target) : pipeline(tar, target);
        // Observe write errors while the entries are still streaming.
        written.catch(() => {});
        try {
          for (const member of members) {
            const name = path.relative(root, member).split(path.sep).join('/');
            const { size, mtime, mode } = statSync(member);
            await pipeline(createReadStream(member), tar.entry({ name, size, mtime, mode: mode & 0o777 }));
          }
          tar.finalize();
          await written;
        } catch (error) {
          tar.destroy(error);
          await written.catch(() => {});
          throw error;
        }
      }
      return isDirectory || path.isAbsolute(destination) ? destination : output;
    },
    cleanup() {
      if (!isDirectory) rmSync(root, { recursive: true, force: true });
    }
  };
}
