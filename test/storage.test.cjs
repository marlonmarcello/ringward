const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Storage } = require('../src/storage.cjs');
const { Manager } = require('../src/manager.cjs');

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ringward-storage-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const source = path.join(root, 'old');
  let target = path.join(root, 'new');
  await fs.mkdir(target);
  target = await fs.realpath(target);
  const manager = new Manager(source);
  await manager.init({ saves: path.join(root, 'saves'), game: '', me3: '' });
  const storage = new Storage(source);
  const write = async (relative, value) => {
    const file = path.join(source, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, value);
  };
  return { root, source, target, manager, storage, write };
}

test('separate mods and backup folders survive a data move and preserve loadouts and snapshots', async t => {
  const { root, source, target, manager, storage, write } = await setup(t);
  const mod = path.join(root, 'package');
  await fs.mkdir(path.join(mod, 'parts'), { recursive: true });
  await fs.writeFile(path.join(mod, 'parts', 'Armor.partsbnd.dcx'), 'armor');
  const imported = await manager.importMod(mod, manager.state.active, {}, true);
  await write('library/archives/test.zip', 'original');
  await write('library/unrelated.txt', 'keep');
  const saves = manager.state.settings.saves;
  const save = '76561198000000001/ER0000.sl2';
  await fs.mkdir(path.dirname(path.join(saves, save)), { recursive: true });
  await fs.writeFile(path.join(saves, save), 'save');
  const backup = await manager.backups.create('Manual', manager.state.active, [save]);
  const backups = path.join(root, 'myBackups');
  const data = path.join(root, 'data');
  await fs.mkdir(backups);
  await fs.mkdir(data);
  const transfer = async (to, section) => {
    const plan = await storage.prepare(to, [], section);
    await storage.transfer(plan, async () => {}, () => {});
    return plan;
  };
  const library = await transfer(target, 'library');
  assert.equal((await storage.removeOriginal(library, () => {})).remaining, 0);
  await assert.rejects(fs.access(manager.modRoot(imported.id)), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(source, 'library', 'unrelated.txt'), 'utf8'), 'keep');
  await transfer(backups, 'backups');
  const dataMove = await transfer(data);
  await storage.removeOriginal(dataMove, () => {});
  assert.equal(await fs.readFile(path.join(source, 'backups', backup.id, save), 'utf8'), 'save');
  const next = new Manager(await new Storage(source).load());
  await next.init({});
  assert.equal(next.at('library'), target);
  assert.equal(await fs.readFile(path.join(next.archives, 'test.zip'), 'utf8'), 'original');
  assert.equal(await fs.readFile(next.plan(next.state.active).winners.get('parts/armor.partsbnd.dcx').source, 'utf8'), 'armor');
  assert.equal(await fs.readFile(path.join(await next.backups.folder(backup.id), save), 'utf8'), 'save');
  assert.equal(next.backups.root, await fs.realpath(backups));
  await fs.mkdir(path.join(data, 'library'));
  await transfer(path.join(data, 'library'), 'library');
  const reset = new Manager(data);
  await reset.init({});
  assert.equal(reset.state.locations.library, undefined);
  assert.equal(await fs.readFile(path.join(reset.archives, 'test.zip'), 'utf8'), 'original');
});

test('custom locations cannot overlap, vanish silently, or replace another library', async t => {
  const { root, source, target, storage } = await setup(t);
  const plan = await storage.prepare(target, [], 'backups');
  await storage.transfer(plan, async () => {}, () => {});
  const nested = path.join(target, 'mods');
  await fs.mkdir(nested);
  await assert.rejects(storage.prepare(nested, [], 'library'), /separate storage/);
  await assert.rejects(storage.prepare(path.join(source, 'scratch'), [], 'library'), /separate/);
  await fs.rename(target, path.join(root, 'offline'));
  await assert.rejects(new Storage(source).load(), /Reconnect/);
  await assert.rejects(new Manager(source).init({}), /Reconnect/);
  await assert.rejects(fs.access(target), { code: 'ENOENT' });
});

test('storage transfer preserves data and rebases managed tool, log, and backup paths', async t => {
  const { source, target, manager, storage, write } = await setup(t);
  await write('library/mod/config.ini', 'mod settings');
  await write('reshade/ReShade.ini', 'TutorialProgress=4');
  await write('reshade/presets/mod/preset.ini', 'saved shader values');
  await write('backups/backup/save.sl2', 'snapshot');
  await write('tools/me3/bin/me3.exe', 'tool');
  await write('nexus-key.bin', Buffer.from([1, 2, 3]));
  await write('window-state.json', '{"maximized":true}');
  await manager.update(state => {
    state.settings.me3 = path.join(source, 'tools', 'me3', 'bin', 'me3.exe');
    state.settings.smithbox = path.join(source, 'tools', 'smithbox');
    state.lastLog = path.join(source, 'runs', 'launch', 'me3.log');
    state.lastVisualLog = path.join(source, 'reshade', 'ReShade.log');
    state.pendingBackupDeletions = [{ id: 'backup', root: path.join(source, 'backups') }];
  });
  const original = await fs.readFile(manager.db, 'utf8');
  let closedChecks = 0;
  await storage.transfer(await storage.prepare(target), async () => { closedChecks++; }, () => {});
  assert.equal(closedChecks, 2);
  assert.equal(await new Storage(source).load(), target);
  assert.equal(await fs.readFile(path.join(target, 'library/mod/config.ini'), 'utf8'), 'mod settings');
  assert.equal(await fs.readFile(path.join(target, 'reshade/ReShade.ini'), 'utf8'), 'TutorialProgress=4');
  assert.equal(await fs.readFile(path.join(target, 'backups/backup/save.sl2'), 'utf8'), 'snapshot');
  assert.deepEqual(await fs.readFile(path.join(target, 'nexus-key.bin')), Buffer.from([1, 2, 3]));
  const moved = JSON.parse(await fs.readFile(path.join(target, 'manager.json'), 'utf8'));
  assert.equal(moved.settings.me3, path.join(target, 'tools', 'me3', 'bin', 'me3.exe'));
  assert.equal(moved.settings.smithbox, path.join(target, 'tools', 'smithbox'));
  assert.equal(moved.lastLog, path.join(target, 'runs', 'launch', 'me3.log'));
  assert.equal(moved.lastVisualLog, path.join(target, 'reshade', 'ReShade.log'));
  assert.equal(moved.pendingBackupDeletions[0].root, path.join(target, 'backups'));
  assert.deepEqual(moved.profiles, manager.state.profiles);
  assert.equal(moved.settings.saves, manager.state.settings.saves);
  assert.equal(await fs.readFile(manager.db, 'utf8'), original);
});

test('interrupted transfers and newly started games keep the original location active', async t => {
  const { root, target, storage, write } = await setup(t);
  await write('library/mod/file.bin', 'asset');
  const plan = await storage.prepare(target);
  let closedChecks = 0;
  await assert.rejects(storage.transfer(plan, async () => {
    if (++closedChecks === 2) throw new Error('Game started');
  }, () => {}), /Game started/);
  assert.equal(await new Storage(storage.defaultRoot).load(), storage.defaultRoot);
  assert.deepEqual(await fs.readdir(target), []);
  assert.equal((await fs.readdir(root)).some(name => name.startsWith('.ringward-transfer-')), false);
});

test('a failed location switch leaves the original and the verified destination intact', async t => {
  const { source, target, storage, write } = await setup(t);
  await write('library/file.bin', 'asset');
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === storage.pointer) throw new Error('Pointer is read-only');
    return rename(from, to);
  });
  await assert.rejects(storage.transfer(await storage.prepare(target), async () => {}, () => {}), /original storage is still active/);
  assert.equal(await new Storage(source).load(), source);
  assert.equal(await fs.readFile(path.join(target, 'library/file.bin'), 'utf8'), 'asset');
  assert.equal(await fs.readFile(path.join(source, 'library/file.bin'), 'utf8'), 'asset');
});

test('storage rejects nested folders, game folders, nonempty targets, and redirected contents', async t => {
  const { source, target, storage, write } = await setup(t);
  await fs.mkdir(path.join(source, 'nested'));
  await assert.rejects(storage.prepare(path.join(source, 'nested')), /separate folder/);
  await assert.rejects(storage.prepare(target, [target]), /dedicated data folder/);
  await fs.writeFile(path.join(target, 'existing.txt'), 'do not overwrite');
  await assert.rejects(storage.prepare(target), /empty folder/);
  await fs.unlink(path.join(target, 'existing.txt'));
  await write('library/mod.txt', 'asset');
  await fs.symlink(target, path.join(source, 'library', 'redirect'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(storage.prepare(target), /redirected/);
});

test('unavailable custom storage is not replaced with an empty library and can be relocated', async t => {
  const { root, source, target, manager, storage } = await setup(t);
  await manager.update(state => { state.settings.me3 = path.join(source, 'tools', 'me3.exe'); });
  await storage.transfer(await storage.prepare(target), async () => {}, () => {});
  let renamed = path.join(root, 'relocated');
  await fs.rename(target, renamed);
  renamed = await fs.realpath(renamed);
  const reopened = new Storage(source);
  await assert.rejects(reopened.load(), { code: 'ENOENT' });
  await assert.rejects(fs.access(target), { code: 'ENOENT' });
  await reopened.useExisting(renamed);
  assert.equal(await new Storage(source).load(), renamed);
  const state = JSON.parse(await fs.readFile(path.join(renamed, 'manager.json'), 'utf8'));
  assert.equal(state.settings.me3, path.join(renamed, 'tools', 'me3.exe'));
});

test('recovery rejects redirected managed folders before changing the location or candidate settings', async t => {
  const { root, source, target, storage } = await setup(t);
  await storage.transfer(await storage.prepare(target), async () => {}, () => {});
  const pointer = await fs.readFile(storage.pointer, 'utf8');
  const candidate = path.join(root, 'candidate');
  const manager = new Manager(candidate);
  await manager.init({ game: '', me3: '', saves: path.join(root, 'saves') });
  await manager.update(state => {
    state.storageRoot = source;
    state.settings.me3 = path.join(source, 'tools', 'me3.exe');
  });
  const index = await fs.readFile(manager.db, 'utf8');
  await fs.rmdir(path.join(candidate, 'library'));
  await fs.symlink(source, path.join(candidate, 'library'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(storage.useExisting(candidate), /redirected file or folder/);
  assert.equal(storage.root, target);
  assert.equal(await fs.readFile(storage.pointer, 'utf8'), pointer);
  assert.equal(await fs.readFile(manager.db, 'utf8'), index);
});

test('custom storage startup rejects a redirect introduced inside a managed folder', async t => {
  const { source, target, storage, write } = await setup(t);
  await write('library/mod/file.bin', 'asset');
  await storage.transfer(await storage.prepare(target), async () => {}, () => {});
  const pointer = await fs.readFile(storage.pointer, 'utf8');
  const redirect = path.join(target, 'library', 'mod', 'redirect');
  await fs.symlink(source, redirect, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(new Storage(source).load(), /redirected file or folder/);
  assert.equal(await fs.readFile(storage.pointer, 'utf8'), pointer);
  await fs.unlink(redirect);
  assert.equal(await new Storage(source).load(), target);
});

test('default storage retains existing support for a redirected backup folder', async t => {
  const { root, source, storage } = await setup(t);
  const redirected = path.join(root, 'redirected-backups');
  await fs.rename(path.join(source, 'backups'), redirected);
  await fs.symlink(redirected, path.join(source, 'backups'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await storage.load(), source);
  const manager = new Manager(source);
  await manager.init({});
  assert.equal(await manager.backups.resolvedRoot(), await fs.realpath(redirected));
});

test('startup removes only a marked incomplete transfer and preserves unrelated folders', async t => {
  const { root, source, target, storage } = await setup(t);
  const parentAlias = path.join(root, 'transfer-parent');
  await fs.symlink(root, parentAlias, process.platform === 'win32' ? 'junction' : 'dir');
  const stage = await fs.mkdtemp(path.join(parentAlias, '.ringward-transfer-'));
  const record = { stage, target, token: 'owned-transfer' };
  await fs.writeFile(path.join(stage, '.ringward-transfer.json'), JSON.stringify(record));
  await fs.writeFile(path.join(stage, 'partial.bin'), 'incomplete');
  await fs.writeFile(storage.journal, JSON.stringify(record));
  assert.equal(await storage.load(), source);
  await assert.rejects(fs.access(stage), { code: 'ENOENT' });
  assert.deepEqual(await fs.readdir(target), []);

  const unrelated = path.join(root, 'unrelated');
  await fs.mkdir(unrelated);
  await fs.writeFile(path.join(unrelated, 'keep.txt'), 'preserved');
  await fs.writeFile(storage.journal, JSON.stringify({ ...record, stage: unrelated }));
  assert.equal(await storage.load(), source);
  assert.equal(await fs.readFile(path.join(unrelated, 'keep.txt'), 'utf8'), 'preserved');
});

test('managed paths are rebased when the source was opened through a path alias', async t => {
  const { root, source, target, manager } = await setup(t);
  const alias = path.join(root, 'alias');
  await fs.symlink(source, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await manager.update(state => { state.settings.me3 = path.join(alias, 'tools', 'me3.exe'); });
  const storage = new Storage(alias);
  await storage.transfer(await storage.prepare(target), async () => {}, () => {});
  const state = JSON.parse(await fs.readFile(path.join(target, 'manager.json'), 'utf8'));
  assert.equal(state.settings.me3, path.join(target, 'tools', 'me3.exe'));
});

test('optional cleanup removes verified originals and keeps the active location and app caches', async t => {
  const { source, target, storage, write } = await setup(t);
  await write('library/mod/file.bin', 'asset');
  await write('reshade/preset.ini', 'visual settings');
  await write('Cache/file.bin', 'browser cache');
  const plan = await storage.prepare(target);
  await assert.rejects(storage.removeOriginal(plan, () => {}), /storage locations changed/);
  assert.equal(await fs.readFile(path.join(source, 'library/mod/file.bin'), 'utf8'), 'asset');
  await storage.transfer(plan, async () => {}, () => {});
  assert.deepEqual(await storage.removeOriginal(plan, () => {}), { remaining: 0, recovery: null });
  assert.equal(await new Storage(source).load(), target);
  await assert.rejects(fs.access(path.join(source, 'library')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(source, 'manager.json')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(source, 'Cache/file.bin'), 'utf8'), 'browser cache');
  assert.equal(await fs.readFile(path.join(target, 'library/mod/file.bin'), 'utf8'), 'asset');
  assert.equal(await fs.readFile(path.join(target, 'reshade/preset.ini'), 'utf8'), 'visual settings');
  assert.ok((await fs.stat(path.join(target, 'manager.json'))).isFile());
});

test('cleanup preserves changed originals, new files, and originals whose destination changed', async t => {
  const { source, target, storage, write } = await setup(t);
  await write('library/edited.bin', 'before');
  await write('library/target-changed.bin', 'original');
  const plan = await storage.prepare(target);
  await storage.transfer(plan, async () => {}, () => {});
  await write('library/edited.bin', 'edited after transfer');
  await write('library/new.bin', 'new file');
  await fs.writeFile(path.join(target, 'library/target-changed.bin'), 'destination edited');
  const result = await storage.removeOriginal(plan, () => {});
  assert.equal(result.remaining, 3);
  assert.equal(result.recovery, null);
  assert.equal(await fs.readFile(path.join(source, 'library/edited.bin'), 'utf8'), 'edited after transfer');
  assert.equal(await fs.readFile(path.join(source, 'library/new.bin'), 'utf8'), 'new file');
  assert.equal(await fs.readFile(path.join(source, 'library/target-changed.bin'), 'utf8'), 'original');
  assert.equal(await new Storage(source).load(), target);
});

test('cleanup restores a file if its bytes change before deletion', async t => {
  const { source, target, storage, write } = await setup(t);
  await write('library/file.bin', 'original');
  const plan = await storage.prepare(target);
  await storage.transfer(plan, async () => {}, () => {});
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    await rename(from, to);
    if (from === path.join(plan.source, 'library/file.bin')) await fs.writeFile(to, 'newer edits');
  });
  const result = await storage.removeOriginal(plan, () => {});
  assert.equal(result.remaining, 1);
  assert.equal(await fs.readFile(path.join(source, 'library/file.bin'), 'utf8'), 'newer edits');
  assert.equal(await fs.readFile(path.join(target, 'library/file.bin'), 'utf8'), 'original');
});

test('cleanup preserves a recoverable file if Windows prevents deletion and its original path is occupied', async t => {
  const { source, target, storage, write } = await setup(t);
  await write('library/file.bin', 'original');
  const plan = await storage.prepare(target);
  await storage.transfer(plan, async () => {}, () => {});
  const unlink = fs.unlink;
  t.mock.method(fs, 'unlink', async file => {
    if (file.includes('.ringward-cleanup-') && path.basename(file) === '0') {
      await write('library/file.bin', 'a new file at the old path');
      throw new Error('Windows has the file open');
    }
    return unlink(file);
  });
  const result = await storage.removeOriginal(plan, () => {});
  assert.equal(result.remaining, 1);
  assert.ok(result.recovery);
  assert.equal(await fs.readFile(path.join(result.recovery, '0'), 'utf8'), 'original');
  const manifest = JSON.parse(await fs.readFile(path.join(result.recovery, 'original-paths.json'), 'utf8'));
  assert.equal(manifest.files[0], path.join('library', 'file.bin'));
  assert.equal(await fs.readFile(path.join(source, 'library/file.bin'), 'utf8'), 'a new file at the old path');
  assert.equal(await new Storage(source).load(), target);
});
