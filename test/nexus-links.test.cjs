const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { Manager } = require('../src/manager.cjs');
const nexus = require('../src/nexus.cjs');

const grim = 'REVENANT - Grim-8-1-2-1-1695769136.zip';
const lush = 'REVENANT - Lush-8-1-0-1-1695769266.zip';

async function library(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ringward-nexus-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manager = new Manager(root);
  await manager.init({});
  await manager.update(state => {
    state.mods = [grim, lush].map((archive, index) => ({
      id: String(index), name: index ? 'Lush' : 'Grim', archive, files: [], csvs: [], nexus: null
    }));
  });
  return manager;
}

test('only Elden Ring Nexus pages and positive IDs can be linked', () => {
  assert.equal(nexus.parseMod(' 8757 '), '8757');
  assert.equal(nexus.parseMod('https://www.nexusmods.com/eldenring/mods/8?tab=files&file_id=123'), '8');
  assert.equal(nexus.parseMod('https://nexusmods.com/games/eldenring/mods/8/'), '8');
  for (const value of ['0', '8e3', 'https://www.nexusmods.com/skyrim/mods/8',
    'https://www.nexusmods.com.example.org/eldenring/mods/8', 'https://name@www.nexusmods.com/eldenring/mods/8']) {
    assert.throws(() => nexus.parseMod(value), /Elden Ring/);
  }
  assert.equal(nexus.suggestion({ archive: 'Snow Witch-8757-1-1-1759266379 (1).7z' }), '8757');
  assert.equal(nexus.suggestion({ archive: 'Armor-12-v1-1695769136.RAR' }), '12');
  assert.equal(nexus.suggestion({ archive: 'Armor-12-1-1.zip' }), null);
  assert.equal(nexus.suggestion({ archive: grim, importedFolder: true }), null);
});

test('two suggestions can share a page without claiming any installed file', async t => {
  const manager = await library(t);
  assert.deepEqual(manager.snapshot().mods.map(mod => mod.nexusSuggestion), ['8', '8']);
  await manager.editNexus('confirm', ['0', '1']);
  assert.deepEqual(manager.snapshot().mods.map(mod => mod.nexus), [{ modId: '8' }, { modId: '8' }]);
  assert.equal(manager.nexusMod({ modId: '8', fileId: '120' }), undefined);
  await manager.rememberDuplicate(manager.mod('0'), { nexus: { modId: '8', fileId: '120', version: '1.2.1' } });
  assert.equal(manager.nexusMod({ modId: '8', fileId: '120' }).id, '0');
  assert.equal(manager.nexusMod({ modId: '8', fileId: '121' }), undefined);
  await manager.editNexus('link', ['0'], '8');
  assert.equal(manager.mod('0').nexus.version, '1.2.1');
  await manager.editNexus('link', ['0'], '8757');
  assert.deepEqual(manager.mod('0').nexus, { modId: '8757' });
  await manager.rememberDuplicate(manager.mod('0'), { nexus: { modId: '8', fileId: '120' } });
  assert.equal(manager.mod('0').nexus.modId, '8757');
});

test('dismissal, unlinking and corrections persist, and a stale batch never partially commits', async t => {
  const manager = await library(t);
  await manager.editNexus('dismiss', ['1']);
  await assert.rejects(manager.editNexus('confirm', ['0', '1']), /suggestion changed/);
  assert.equal(manager.mod('0').nexus, null);
  await manager.editNexus('link', ['0'], 'https://www.nexusmods.com/eldenring/mods/8');
  await manager.editNexus('unlink', ['0']);
  const reopened = new Manager(manager.root);
  await reopened.init({});
  assert.deepEqual(reopened.snapshot().mods.map(mod => mod.nexusSuggestion), [null, null]);
  await reopened.rememberDuplicate(reopened.mod('0'), { nexus: { modId: '8', fileId: '120' } });
  assert.equal(reopened.mod('0').nexus, null);
  await reopened.editNexus('link', ['1'], '10');
  assert.deepEqual(reopened.mod('1').nexus, { modId: '10' });
});

test('verification checks the original archive, rejects ambiguity and preserves conflicting manual links', async t => {
  const manager = await library(t);
  const original = manager.at(grim);
  const bytes = Buffer.from('original archive');
  await manager.update(state => { state.mods[0].sourceKey = 'archive:' + createHash('sha256').update(bytes).digest('hex'); });
  const result = { mod: { mod_id: 8, name: 'REVENANT', domain_name: 'eldenring' },
    file_details: { file_id: 120, name: 'Grim', version: '1.2.1' } };
  let matches = [result, result];
  const lookup = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'https://api.nexusmods.com/v1/games/eldenring/mods/md5_search/' +
      createHash('md5').update(bytes).digest('hex') + '.json');
    return Response.json(matches);
  });
  await fs.writeFile(original, 'wrong archive');
  await assert.rejects(manager.verifyNexus('0', 'test', original), /differs/);
  assert.equal(lookup.mock.callCount(), 0);
  await fs.writeFile(original, bytes);
  await assert.rejects(manager.verifyNexus('0', 'test', original), /unique file/);
  assert.equal(manager.mod('0').nexus, null);
  matches = [result];
  await manager.editNexus('link', ['0'], '99');
  await assert.rejects(manager.verifyNexus('0', 'test', original), /existing link was kept/);
  assert.equal(manager.mod('0').nexus.modId, '99');
  await manager.editNexus('unlink', ['0']);
  await manager.verifyNexus('0', 'test', original);
  assert.equal(manager.mod('0').nexus.fileId, '120');
  assert.equal(manager.mod('0').nexus.version, '1.2.1');
  assert.equal(manager.snapshot().mods[0].archiveMd5, undefined);
});
