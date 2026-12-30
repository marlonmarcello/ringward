const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { Manager } = require('../src/manager.cjs');

const asset = 'parts/Armor.partsbnd.dcx';

async function setup(t) {
  // Windows runners can expose TEMP through an 8.3 alias. Use the real path for move checks.
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'ringward-library-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manager = new Manager(path.join(root, 'data'));
  manager.assertClosed = async () => {};
  await manager.init({});
  const source = path.join(root, 'Silver Armor');
  async function create(folder, text) {
    await fs.mkdir(path.join(folder, 'parts'), { recursive: true });
    await fs.writeFile(path.join(folder, asset), text);
  }
  return { manager, source, create };
}

test('existing mods migrate once, preserving profile order, file case and unrelated folders', async t => {
  const { manager, create } = await setup(t);
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const library = manager.at('library');
  await fs.mkdir(path.join(library, 'Archives'));
  await fs.writeFile(path.join(library, 'Archives', 'Armor.zip'), 'download');
  await create(path.join(library, 'mods', 'armor'), 'unrelated');
  for (const id of ids) await create(path.join(library, id), id);
  await manager.update(state => {
    state.mods = ids.map((id, i) => ({
      id, name: i === 2 ? 'Con' : 'Armor-123-1-0-1695769136', archive: 'Armor.zip',
      originalArchive: 'Armor.zip', files: [asset], csvs: []
    }));
    state.profiles[0].mods = ids.map(id => ({ id, enabled: true })).reverse();
  });
  const order = manager.state.profiles[0].mods;
  await manager.init({});
  await manager.init({});
  assert.deepEqual(manager.state.profiles[0].mods, order);
  assert.deepEqual(manager.state.mods.map(item => item.directory), ['armor (2)', 'armor (3)', '_con']);
  assert.deepEqual((await fs.readdir(library)).sort(), ['archives', 'mods']);
  assert.equal(await fs.readFile((await manager.modStorage(ids[0])).archive, 'utf8'), 'download');
  assert.equal(await fs.readFile(path.join(library, 'mods', 'armor', asset), 'utf8'), 'unrelated');
  for (const id of ids) assert.equal(await fs.readFile(path.join(manager.modRoot(id), asset), 'utf8'), id);
});

test('a failed final save resumes migration with the same allocated names', async t => {
  const { manager, create } = await setup(t);
  const id = randomUUID();
  await create(manager.at('library', id), 'test');
  await manager.update(state => state.mods.push({ id, name: 'Moon', archive: 'Moon.zip', files: [asset] }));
  const commit = manager.commit.bind(manager);
  manager.commit = async next => {
    if (!next.pendingLibraryMoves) throw Error('Interrupted');
    await commit(next);
  };
  await assert.rejects(manager.init({}), /Interrupted/);
  manager.commit = commit;
  await manager.init({});
  assert.equal(manager.state.pendingLibraryMoves, undefined);
  assert.equal(manager.modRoot(id), manager.at('library', 'mods', 'moon'));
  assert.equal(await fs.readFile(path.join(manager.modRoot(id), asset), 'utf8'), 'test');
});

test('folder moves preserve all files and empty subfolders, and duplicate imports keep their source', async t => {
  const { manager, source, create } = await setup(t);
  await create(source, 'armor');
  await fs.mkdir(path.join(source, 'Empty'));
  const move = () => manager.importMod(source, manager.state.active, { moveFolder: true }, true);
  const item = await move();
  assert.deepEqual(item.warnings, []);
  await assert.rejects(fs.access(source), { code: 'ENOENT' });
  assert.equal(manager.modRoot(item.id), manager.at('library', 'mods', 'silver armor'));
  assert.deepEqual((await fs.readdir(manager.modRoot(item.id))).sort(), ['Empty', 'parts']);
  assert.equal(await fs.readFile(path.join(manager.modRoot(item.id), asset), 'utf8'), 'armor');
  await create(source, 'armor');
  assert.ok((await move()).duplicate);
  assert.equal(await fs.readFile(path.join(source, asset), 'utf8'), 'armor');
  await create(source, 'variant');
  const variant = await manager.importMod(source, null, { moveFolder: false }, true);
  assert.equal(manager.mod(variant.id).directory, 'silver armor (2)');
  assert.equal(await fs.readFile(path.join(source, asset), 'utf8'), 'variant');
});

test('folder cleanup preserves changed files, protected sources and failed imports', async t => {
  const { manager, source, create } = await setup(t);
  await create(source, 'before');
  const move = folder => manager.importMod(folder, null, { moveFolder: true }, true);
  const commit = manager.commit.bind(manager);
  manager.commit = async () => { throw Error('Save failed'); };
  await assert.rejects(move(source), /Save failed/);
  assert.equal(await fs.readFile(path.join(source, asset), 'utf8'), 'before');
  manager.commit = async next => {
    await commit(next);
    await create(source, 'after');
  };
  const item = await move(source);
  assert.ok(item.warnings.length);
  assert.equal(await fs.readFile(path.join(source, asset), 'utf8'), 'after');
  assert.equal(await fs.readFile(path.join(manager.modRoot(item.id), asset), 'utf8'), 'before');
  manager.commit = commit;
  const protectedSource = manager.at('tools', 'mod');
  await create(protectedSource, 'tool');
  assert.match((await move(protectedSource)).warnings.join(), /protected/);
  assert.equal(await fs.readFile(path.join(protectedSource, asset), 'utf8'), 'tool');
});
