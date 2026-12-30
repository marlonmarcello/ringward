const fs = require('node:fs/promises');
const { createReadStream, constants } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { atomicWrite } = require('./platform.cjs');

const FOLDERS = ['library', 'backups', 'tools', 'reshade', 'builds', 'runs'];
const FILES = ['manager.json', 'nexus-key.bin', 'window-state.json'];
const LOCATIONS = ['library', 'backups'];
const TRANSFER_MARKER = '.ringward-transfer.json';

function within(parent, child) {
  const relative = path.relative(parent, child);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

function localFolder(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || folder.startsWith('\\\\')) {
    throw new Error('Choose a folder on a local drive. Network storage is not supported by ME3.');
  }
}

async function metadata(file) {
  return fs.lstat(file, { bigint: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
}

async function hash(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}

function managed(name, section, locations) {
  if (!section) return (FOLDERS.includes(name) && !locations?.[name]) || FILES.includes(name);
  if (section === 'library' && ['archives', 'mods', 'Archives'].includes(name)) return true;
  const id = section === 'backups' ? name.replace(/\.deleting$/, '') : name;
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
}

async function inventory(root, section, locations) {
  const files = [];
  async function visit(relative) {
    const entry = await metadata(path.join(root, relative));
    if (!entry) return;
    if (entry.isSymbolicLink()) throw new Error('Storage contains a redirected file or folder. Choose a folder with local, regular contents.');
    if (entry.isDirectory()) {
      for (const name of (await fs.readdir(path.join(root, relative))).sort()) await visit(path.join(relative, name));
    } else if (entry.isFile()) {
      files.push({ relative, size: entry.size, modified: entry.mtimeNs });
    } else {
      throw new Error('Storage contains an unsupported file.');
    }
  }
  const names = section ? (await fs.readdir(root)).sort() : [...FOLDERS, ...FILES];
  for (const name of names) if (managed(name, section, locations)) await visit(name);
  return files;
}

async function validateLocations(root, state) {
  const used = [root];
  for (const field of LOCATIONS) {
    const location = state.locations?.[field];
    if (!location) continue;
    localFolder(location);
    const real = await fs.realpath(location).catch(() => null);
    if (!real || path.relative(real, location) || !(await fs.stat(real)).isDirectory() ||
        used.some(other => within(other, real) || within(real, other))) {
      throw new Error('Reconnect the drive and check the Ringward ' + field + ' folder at ' + location);
    }
    used.push(real);
  }
}

async function readState(root) {
  const file = path.join(root, 'manager.json');
  const info = await metadata(file);
  if (!info?.isFile() || info.isSymbolicLink()) throw new Error('Choose a Ringward data folder containing manager.json.');
  const state = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!state.settings || !Array.isArray(state.mods) || !Array.isArray(state.profiles) || !Array.isArray(state.backups)) {
    throw new Error('This folder does not contain valid Ringward data.');
  }
  return state;
}

function relocateState(state, source, target, sourceAlias = source) {
  const sources = [...new Set([source, sourceAlias, state.storageRoot].filter(value =>
    typeof value === 'string' && path.isAbsolute(value)))];
  const next = structuredClone(state);
  next.storageRoot = target;
  const rebase = (value, subfolder = '') => {
    if (typeof value !== 'string' || !path.isAbsolute(value)) return value;
    const original = sources.find(root => within(path.join(root, subfolder), value));
    return original ? path.join(target, path.relative(original, value)) : value;
  };
  for (const field of ['me3', 'smithbox']) {
    next.settings[field] = rebase(next.settings[field], 'tools');
  }
  next.lastLog = rebase(next.lastLog);
  if (next.lastVisualLog) next.lastVisualLog = rebase(next.lastVisualLog);
  for (const item of next.pendingBackupDeletions ?? []) {
    if (item.root && sources.some(root => !path.relative(path.join(root, 'backups'), item.root))) {
      item.root = path.join(target, 'backups');
    }
  }
  return next;
}

class Storage {
  constructor(defaultRoot) {
    this.defaultRoot = path.resolve(defaultRoot);
    this.root = this.defaultRoot;
    this.pointer = path.join(this.defaultRoot, 'storage-location.json');
    this.journal = path.join(this.defaultRoot, 'storage-transfer.json');
  }

  async load() {
    await this.recoverTransfer();
    const saved = await fs.readFile(this.pointer, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (saved === null) {
      this.root = this.defaultRoot;
      if (await metadata(path.join(this.root, 'manager.json'))) await validateLocations(this.root, await readState(this.root));
      return this.root;
    }
    const { directory } = JSON.parse(saved);
    localFolder(directory);
    const root = await fs.realpath(directory);
    localFolder(root);
    const state = await readState(root);
    await validateLocations(root, state);
    await inventory(root, null, state.locations);
    if (state.storageRoot && path.isAbsolute(state.storageRoot) && path.relative(state.storageRoot, root)) {
      await this.useExisting(root);
    }
    this.root = root;
    return root;
  }

  async useExisting(directory) {
    localFolder(directory);
    const root = await fs.realpath(directory);
    localFolder(root);
    const state = await readState(root);
    await validateLocations(root, state);
    await inventory(root, null, state.locations);
    if (state.storageRoot && path.isAbsolute(state.storageRoot) && path.relative(state.storageRoot, root)) {
      await atomicWrite(path.join(root, 'manager.json'), JSON.stringify(relocateState(state, state.storageRoot, root), null, 2));
    }
    await atomicWrite(this.pointer, JSON.stringify({ directory: root }));
    this.root = root;
  }

  async prepare(directory, protectedFolders = [], section = null) {
    if (section !== null && !LOCATIONS.includes(section)) throw new Error('Unknown storage location.');
    localFolder(directory);
    const home = await fs.realpath(this.root);
    const state = await readState(home);
    await validateLocations(home, state);
    const source = section ? (state.locations?.[section] || path.join(home, section)) : home;
    if (path.relative(await fs.realpath(source), source)) throw new Error('The source folder was redirected.');
    const target = await fs.realpath(directory);
    localFolder(target);
    if (path.dirname(target) === target) throw new Error('Choose a dedicated folder inside the drive.');
    if (within(source, target) || within(target, source)) {
      throw new Error('Choose a separate folder outside the current Ringward data folder.');
    }
    const reset = section && !path.relative(path.join(home, section), target);
    const blocked = [...protectedFolders, ...LOCATIONS.map(key => state.locations?.[key])];
    if (section && !reset) blocked.push(home);
    for (const folder of blocked.filter(Boolean)) {
      const resolved = await fs.realpath(folder).catch(() => path.resolve(folder));
      if (within(resolved, target) || within(target, resolved)) {
        throw new Error('Choose a dedicated data folder outside the game, save, and Ringward installation folders. Keep separate storage locations apart.');
      }
    }
    if ((await fs.readdir(target)).length) {
      if (reset) throw new Error('The default folder still contains files. Move your safety copy out of ' + target + ' before resetting.');
      throw new Error('Choose an empty folder. Ringward will transfer your existing data into it.');
    }
    if (state.settings.saves) {
      const saves = await fs.realpath(state.settings.saves).catch(() => path.resolve(state.settings.saves));
      if (within(source, saves) || within(this.root, path.resolve(state.settings.saves))) {
        throw new Error('Your live save folder is inside Ringward’s data folder. Choose an external save folder before transferring.');
      }
    }
    const files = await inventory(source, section, state.locations);
    const bytes = files.reduce((total, file) => total + file.size, 0n);
    const space = await fs.statfs(target, { bigint: true });
    if (space.bavail * space.bsize < bytes + 1024n * 1024n) throw new Error('The destination does not have enough free space for this transfer.');
    return { source, sourceAlias: this.root, target, files, bytes, section, reset, state };
  }

  async transfer(plan, assertClosed, progress) {
    const { source, target, files, section } = plan;
    const home = await fs.realpath(this.root);
    const active = section ? (plan.state.locations?.[section] || path.join(home, section)) : home;
    if (path.relative(source, active) || path.relative(source, await fs.realpath(source)) ||
        path.relative(target, await fs.realpath(target))) throw new Error('The active storage folder changed. Choose the destination again.');
    await assertClosed();
    const stage = await fs.mkdtemp(path.join(path.dirname(target), '.ringward-transfer-'));
    const record = { stage, target, token: randomUUID() };
    let installed = false;
    try {
      await atomicWrite(path.join(stage, TRANSFER_MARKER), JSON.stringify(record));
      await atomicWrite(this.journal, JSON.stringify(record));
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        progress('Transferring ' + file.relative, index / files.length);
        const input = path.join(source, file.relative);
        const output = path.join(stage, file.relative);
        await fs.mkdir(path.dirname(output), { recursive: true });
        await fs.copyFile(input, output);
        const [original, copied] = await Promise.all([hash(input), hash(output)]);
        if (original !== copied) throw new Error('A copied file could not be verified. Your original data is still active.');
        file.digest = original;
      }
      const current = await inventory(source, section, plan.state.locations);
      if (current.length !== files.length || current.some((file, index) =>
        file.relative !== files[index].relative || file.size !== files[index].size || file.modified !== files[index].modified)) {
        throw new Error('Storage files changed during the transfer. Close programs editing these files and try again.');
      }
      if (!section) {
        const next = relocateState(await readState(stage), source, target, plan.sourceAlias);
        const stateText = JSON.stringify(next, null, 2);
        await atomicWrite(path.join(stage, 'manager.json'), stateText);
        files.find(file => file.relative === 'manager.json').targetDigest = createHash('sha256').update(stateText).digest('hex');
      }
      await assertClosed();
      // Removing only an empty directory avoids overwriting anything added to the destination.
      await fs.rmdir(target);
      await fs.rename(stage, target);
      installed = true;
      if (section) {
        const next = await readState(home);
        if (JSON.stringify(next) !== JSON.stringify(plan.state)) throw new Error('Ringward data changed during transfer.');
        next.locations ??= {};
        if (plan.reset) delete next.locations[section];
        else next.locations[section] = target;
        if (section === 'backups') {
          for (const item of next.pendingBackupDeletions ?? []) {
            if (item.root && !path.relative(source, item.root)) item.root = target;
          }
        }
        await atomicWrite(path.join(home, 'manager.json'), JSON.stringify(next, null, 2));
      } else {
        await atomicWrite(this.pointer, JSON.stringify({ directory: target }));
        this.root = target;
      }
      await fs.rm(path.join(target, TRANSFER_MARKER), { force: true }).catch(() => {});
      await fs.rm(this.journal, { force: true }).catch(() => {});
    } catch (error) {
      if (!installed) await this.clearStage(record).catch(() => {});
      else throw new Error('Your original storage is still active. A verified copy is available at ' + target + '.', { cause: error });
      throw error;
    }
  }

  async removeOriginal(plan, progress) {
    const { source, target, files, section } = plan;
    const home = await fs.realpath(this.root);
    const active = section ? ((await readState(home)).locations?.[section] || path.join(home, section)) : home;
    if (path.relative(active, target) || within(source, active) || within(active, source) ||
        path.relative(source, await fs.realpath(source))) {
      throw new Error('The storage locations changed. The previous files were kept.');
    }
    const parkedRoot = await fs.mkdtemp(path.join(source, '.ringward-cleanup-'));
    const manifest = path.join(parkedRoot, 'original-paths.json');
    await atomicWrite(manifest, JSON.stringify({ source, target, files: files.map(file => file.relative) }, null, 2));
    const directories = new Set(section ? [] : FOLDERS.filter(name => managed(name, null, plan.state.locations)));
    let remaining = 0;
    for (let index = 0; index < files.length; index++) {
      const file = files[index];
      const input = path.join(source, file.relative);
      const output = path.join(target, file.relative);
      const parked = path.join(parkedRoot, String(index));
      let moved = false;
      try {
        if (path.isAbsolute(file.relative) || !within(source, input) || input === source ||
            !managed(file.relative.split(path.sep)[0], section, plan.state.locations) ||
            !/^[a-f0-9]{64}$/.test(file.digest ?? '')) {
          throw new Error('Unknown original file.');
        }
        const entry = await metadata(input);
        if (!entry) continue;
        if (!entry.isFile() || entry.isSymbolicLink() || entry.size !== file.size || entry.mtimeNs !== file.modified ||
            path.relative(input, await fs.realpath(input)) || path.relative(output, await fs.realpath(output))) {
          throw new Error('A transferred file changed or was redirected.');
        }
        progress('Removing previous copy of ' + file.relative, index / files.length);
        if (await hash(output) !== (file.targetDigest ?? file.digest)) throw new Error('The destination file changed.');
        // Verify at a private path before deleting, so a replacement at the original
        // filename cannot be deleted after verification.
        await fs.rename(input, parked);
        moved = true;
        if (await hash(parked) !== file.digest) throw new Error('The original file changed.');
        await fs.unlink(parked);
        moved = false;
        for (let directory = path.dirname(file.relative); directory !== '.'; directory = path.dirname(directory)) {
          directories.add(directory);
        }
      } catch {
        remaining++;
        if (moved) {
          try {
            if (path.relative(path.dirname(input), await fs.realpath(path.dirname(input)))) {
              throw new Error('The original folder was redirected.');
            }
            await fs.copyFile(parked, input, constants.COPYFILE_EXCL);
            await fs.unlink(parked);
          } catch {
            // Preserve a parked file if its original path is occupied or unavailable.
          }
        }
      }
    }
    for (const relative of [...directories].sort((a, b) => b.length - a.length)) {
      const folder = path.join(source, relative);
      const entry = await metadata(folder).catch(() => null);
      if (entry?.isDirectory() && !entry.isSymbolicLink() &&
          !path.relative(folder, await fs.realpath(folder).catch(() => ''))) {
        await fs.rmdir(folder).catch(() => {});
      }
    }
    const recoveryFiles = (await fs.readdir(parkedRoot)).filter(name => name !== 'original-paths.json');
    if (!recoveryFiles.length) {
      await fs.unlink(manifest);
      await fs.rmdir(parkedRoot).catch(() => {});
    }
    try { remaining = Math.max(remaining, (await inventory(source, section, plan.state.locations)).length); }
    catch { remaining++; }
    return { remaining, recovery: recoveryFiles.length ? parkedRoot : null };
  }

  async clearStage(record) {
    if (!path.isAbsolute(record.stage) || !path.isAbsolute(record.target) ||
        !path.basename(record.stage).startsWith('.ringward-transfer-')) return;
    const [stageParent, targetParent] = await Promise.all([
      fs.realpath(path.dirname(record.stage)), fs.realpath(path.dirname(record.target))
    ]);
    if (path.relative(stageParent, targetParent)) return;
    const entry = await metadata(record.stage);
    if (entry?.isDirectory() && !entry.isSymbolicLink()) {
      const saved = JSON.parse(await fs.readFile(path.join(record.stage, TRANSFER_MARKER), 'utf8'));
      if (saved.token !== record.token || saved.stage !== record.stage || saved.target !== record.target) return;
      await fs.rm(record.stage, { recursive: true, force: true });
    }
    await fs.rm(this.journal, { force: true });
  }

  async recoverTransfer() {
    const saved = await fs.readFile(this.journal, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (saved) {
      try { await this.clearStage(JSON.parse(saved)); } catch {}
    }
  }
}

module.exports = { Storage, within, validateLocations };
