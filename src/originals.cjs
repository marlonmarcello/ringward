const fs = require('node:fs/promises');
const { constants, createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { within } = require('./storage.cjs');
const { MOD_ARCHIVE, safeEntry } = require('./archive.cjs');

async function hashFile(file, archiveHash) {
  const hash = createHash('sha256');
  for await (const block of createReadStream(file)) {
    hash.update(block);
    archiveHash?.update(block);
  }
  return hash.digest('hex');
}

// MD5 is the lookup key required by Nexus. Keep SHA-256 for duplicate checks.
async function fingerprint(file) {
  const lookup = createHash('md5');
  const sha256 = await hashFile(file, lookup);
  return { sha256, md5: lookup.digest('hex') };
}

async function retainArchive(directory, source, name, sha256) {
  if (safeEntry(name).length !== 1 || !MOD_ARCHIVE.test(name)) throw new Error('Invalid archive filename.');
  await fs.mkdir(directory, { recursive: true });
  if (path.relative(directory, await fs.realpath(directory))) throw new Error('The archive directory was redirected.');
  const { name: stem, ext } = path.parse(name);
  for (let n = 1; n <= 1000; n++) {
    const suffix = ' (' + n + ')' + ext;
    const candidate = n === 1 ? name : stem.slice(0, 255 - suffix.length) + suffix;
    const dest = path.join(directory, candidate);
    try {
      await fs.copyFile(source, dest, constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if ((await fs.lstat(dest)).isFile() && await hashFile(dest) === sha256) return candidate;
      continue;
    }
    if (await hashFile(dest) !== sha256) throw new Error('The copied archive could not be verified. The source was kept.');
    return candidate;
  }
  throw new Error('A different archive is already stored under this name. The source was kept.');
}

// Only called after extraction, archive verification and saving manager.json.
// Park the source before the last check so a replacement cannot be deleted.
async function finishMove(source, info, destination, sha256, protectedFolders) {
  let parked;
  let folder;
  try {
    const current = await fs.lstat(source);
    if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino ||
        current.mtimeMs !== info.mtimeMs || current.ctimeMs !== info.ctimeMs ||
        path.relative(source, await fs.realpath(source))) return 'Source changed or redirected. Both copies were kept.';
    for (const root of protectedFolders.filter(Boolean)) {
      if (within(await fs.realpath(root).catch(() => path.resolve(root)), source)) return 'Source kept in a protected folder.';
    }
    if (!(await fs.lstat(destination)).isFile() || path.relative(destination, await fs.realpath(destination)) ||
        await hashFile(destination) !== sha256) return 'Stored archive changed. The source was kept.';
    folder = await fs.mkdtemp(path.join(path.dirname(source), '.ringward-move-'));
    const file = path.join(folder, path.basename(source));
    await fs.rename(source, file);
    parked = file;
    if (!(await fs.lstat(file)).isFile() || await hashFile(file) !== sha256) throw new Error('Source changed.');
    await fs.unlink(file);
  } catch {
    if (parked) {
      try {
        if (!(await fs.lstat(parked)).isFile()) throw new Error('Source changed.');
        await fs.copyFile(parked, source, constants.COPYFILE_EXCL);
        await fs.unlink(parked);
      } catch {
        return 'The source could not be restored. Recover it from ' + parked;
      }
    }
    return 'Could not safely remove the download. Both copies were kept.';
  } finally {
    if (folder) await fs.rmdir(folder).catch(() => {});
  }
}

// A folder may span volumes. Check the whole tree before removing any file,
// then use the same replacement-safe cleanup as a single archive. Never
// recursively delete the selected folder or remove files added during import.
async function finishFolderMove(source, info, destination, files, protectedFolders) {
  try {
    const current = await fs.lstat(source);
    if (!current.isDirectory() || current.dev !== info.dev || current.ino !== info.ino ||
        path.dirname(source) === source || path.relative(source, await fs.realpath(source))) {
      return 'The source folder changed or was redirected. Both copies were kept.';
    }
    for (const root of protectedFolders.filter(Boolean)) {
      const resolved = await fs.realpath(root).catch(() => path.resolve(root));
      if (within(resolved, source) || within(source, resolved)) return 'Source kept in a protected folder.';
    }
    const expected = new Set(files);
    const verified = [];
    const directories = [];
    async function check(relative) {
      const from = path.join(source, relative);
      const to = path.join(destination, relative);
      if (!(await fs.lstat(to)).isDirectory() || path.relative(to, await fs.realpath(to))) throw Error('Folder changed');
      for (const entry of await fs.readdir(from, { withFileTypes: true })) {
        const child = path.posix.join(relative, entry.name);
        if (entry.isDirectory()) {
          await check(child);
        } else {
          const input = path.join(from, entry.name);
          const output = path.join(to, entry.name);
          if (!entry.isFile() || !expected.delete(child) || !(await fs.lstat(output)).isFile()) throw Error('File changed');
          const stat = await fs.lstat(input);
          const digest = await hashFile(input);
          if (digest !== await hashFile(output)) throw Error('File changed');
          verified.push({ input, output, stat, digest });
        }
      }
      directories.push(from);
    }
    await check('');
    if (expected.size) return 'Source files changed during import. Both copies were kept.';
    for (const { input, output, stat, digest } of verified) {
      const warning = await finishMove(input, stat, output, digest, []);
      if (warning) return warning;
    }
    for (const folder of directories) await fs.rmdir(folder);
  } catch {
    return 'The library copy was saved. Changed or locked files were left in the original folder.';
  }
}

module.exports = { hashFile: file => hashFile(file), fingerprint, retainArchive, finishMove, finishFolderMove };
