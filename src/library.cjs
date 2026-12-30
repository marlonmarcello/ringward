const fs = require('node:fs/promises');
const path = require('node:path');
const { safeEntry, MOD_ARCHIVE } = require('./archive.cjs');

function segment(name) {
  if (!name || path.basename(name) !== name || safeEntry(name).length !== 1) throw new Error('Invalid library directory.');
  return name;
}

function modFolder(root, item) {
  return item.directory ? path.join(root, 'mods', segment(item.directory)) : path.join(root, segment(item.id));
}

function allocate(item, used) {
  let title = item.name || item.archive;
  if (!item.importedFolder && MOD_ARCHIVE.test(item.archive)) {
    title = title.replace(/-[1-9]\d{0,14}-(?:[a-z0-9._]+-){1,10}1\d{9}(?: \(\d+\))?$/i, '');
  }
  let base = Array.from(title.toLowerCase().replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ').trim()).slice(0, 72).join('').replace(/[. ]+$/, '') || 'mod';
  try { segment(base); } catch { base = '_' + base; }
  let name = base;
  for (let n = 2; used.has(name); n++) name = base + ' (' + n + ')';
  used.add(name);
  return name;
}

async function directoryInfo(folder) {
  const entry = await fs.lstat(folder, { bigint: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (entry && (!entry.isDirectory() || entry.isSymbolicLink())) {
    throw new Error('Expected a regular library folder at ' + folder);
  }
  return entry;
}

async function usedDirectories(root, mods) {
  const folder = path.join(root, 'mods');
  await fs.mkdir(folder, { recursive: true });
  await directoryInfo(folder);
  return new Set([...(await fs.readdir(folder)), ...mods.map(item => item.directory).filter(Boolean)]
    .map(name => name.toLowerCase()));
}

async function newDirectory(root, mods, item) {
  return allocate(item, await usedDirectories(root, mods));
}

// Record the chosen names before any moves. A restart after a partial batch
// can recognize a completed rename by the directory's filesystem identity.
async function migrateLibrary(manager) {
  const root = manager.at('library');
  const names = await fs.readdir(root);
  const legacy = manager.state.mods.filter(item => !item.directory && names.includes(item.id) &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id));
  if (!manager.state.pendingLibraryMoves && !legacy.length && !names.includes('Archives')) return;
  await manager.assertClosed();
  if (names.includes('Archives')) {
    const old = path.join(root, 'Archives');
    await directoryInfo(old);
    if (names.includes('archives')) throw new Error('Two archive folders exist in ' + root + '. Keep a single archives folder.');
    await fs.rename(old, manager.archives);
  }
  if (!manager.state.pendingLibraryMoves) {
    if (!legacy.length) return;
    const used = await usedDirectories(root, manager.state.mods);
    const moves = [];
    for (const item of legacy) {
      const entry = await directoryInfo(modFolder(root, item));
      moves.push({ id: item.id, directory: allocate(item, used), inode: String(entry.ino) });
    }
    await manager.update(state => { state.pendingLibraryMoves = moves; });
  }
  await directoryInfo(path.join(root, 'mods'));
  const moves = manager.state.pendingLibraryMoves;
  for (const move of moves) {
    const item = manager.mod(move.id);
    const source = modFolder(root, item);
    const dest = modFolder(root, move);
    const before = await directoryInfo(source);
    const after = await directoryInfo(dest);
    if (before && after || String((before || after)?.ino) !== move.inode) {
      throw new Error('Library migration paused. Check the original and destination folders: ' + source + ' and ' + dest);
    }
    if (before) await fs.rename(source, dest);
  }
  await manager.update(state => {
    for (const move of moves) state.mods.find(item => item.id === move.id).directory = move.directory;
    delete state.pendingLibraryMoves;
  });
}

module.exports = { migrateLibrary, modFolder, newDirectory };
