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

// ZIP containing parts/Armor.partsbnd.dcx with the single byte "A".
const archive = Buffer.from('UEsDBBQAAAAIANVonV2LntnTAwAAAAEAAAAYAAAAcGFydHMvQXJtb3IucGFydHNibmQuZGN4cwQA' +
  'UEsBAhQAFAAAAAgA1WidXYue2dMDAAAAAQAAABgAAAAAAAAAAAAAAAAAAAAAAHBhcnRzL0FybW9yLnBhcnRzYm5kLmRjeFBLBQYAAAAAAQABAEYAAAA5AAAAAAA=', 'base64');

const matched = id => ({ mod: { mod_id: 8, name: 'REVENANT', domain_name: 'eldenring' },
  file_details: { file_id: id, name: 'Variant', version: '1.2' } });

async function library(t) {
  // Windows runners can expose TEMP through an 8.3 alias. Use the real path for move checks.
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'ringward-nexus-'));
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

test('background matching respects edits made in flight, disconnection and rate limits', async t => {
  const manager = await library(t);
  const ids = ['0', '1'];
  await manager.update(state => state.mods.forEach(mod => { mod.archiveMd5 = mod.id.repeat(32); }));
  const lookup = t.mock.method(globalThis, 'fetch', async () => Response.json([matched(120)]));
  await manager.identifyArchives(ids, '');
  await manager.identifyArchives(ids, 'test', { active: () => false });
  assert.equal(lookup.mock.callCount(), 0);
  lookup.mock.mockImplementationOnce(async () => new Response('', { status: 429 }));
  assert.match((await manager.identifyArchives(ids, 'test')).error, /rate limit/);
  assert.equal(lookup.mock.callCount(), 1);
  let count = 0;
  const result = await manager.identifyArchives(ids, 'test', { write: async task => {
    if (!count++) await manager.editNexus('dismiss', ['0']);
    else await manager.editNexus('link', ['1'], '902');
    await task();
  } });
  assert.equal(result.verified, 0);
  assert.equal(manager.mod('0').nexusIgnored, true);
  assert.deepEqual(manager.mod('1').nexus, { modId: '902' });
  assert.match(result.skipped[0], /Kept/);
});

test('no Nexus result does not stop a batch, and separate variants retain their file IDs', async t => {
  const manager = await library(t);
  await manager.update(state => state.mods.forEach(mod => { mod.archiveMd5 = mod.id.repeat(32); }));
  const lookup = t.mock.method(globalThis, 'fetch', async url => Response.json([matched(url.includes('000000') ? 120 : 121)]));
  lookup.mock.mockImplementationOnce(async () => new Response('', { status: 404 }));
  assert.equal((await manager.scanArchives(null, 'key')).verified, 1);
  assert.equal((await manager.scanArchives(null, 'key')).verified, 1);
  assert.deepEqual(manager.state.mods.map(mod => mod.nexus.fileId), ['120', '121']);
  assert.equal(lookup.mock.callCount(), 3);
});

test('scanning identifies renamed downloads by SHA-256 without changing source or profiles', async t => {
  const manager = await library(t);
  const dir = manager.at('downloads');
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'renamed.zip'), archive);
  await manager.update(state => { state.mods[0].sourceKey = 'archive:' + createHash('sha256').update(archive).digest('hex'); });
  const before = structuredClone(manager.state.profiles);
  t.mock.method(globalThis, 'fetch', async () => Response.json([matched(120)]));
  const result = await manager.scanArchives(dir, 'key');
  assert.equal(result.verified, 1);
  assert.equal(manager.mod('0').archiveMd5, createHash('md5').update(archive).digest('hex'));
  assert.deepEqual(manager.state.profiles, before);
  assert.deepEqual(await fs.readFile(path.join(dir, 'renamed.zip')), archive);
  assert.deepEqual(await fs.readFile(path.join(manager.archives, manager.mod('0').originalArchive)), archive);
});

test('locating a missing archive works without Nexus and survives removing one profile entry', async t => {
  const manager = await library(t);
  const download = manager.at('download.zip');
  await fs.writeFile(download, archive);
  const profile = manager.state.active;
  const { id } = await manager.importMod(download, profile);
  await manager.editProfile({ action: 'duplicate', id: profile, name: 'Other' });
  const other = manager.state.active;
  const stored = await manager.modStorage(id);
  assert.equal(stored.archive, path.join(manager.archives, 'download.zip'));
  await fs.unlink(stored.archive);
  assert.equal((await manager.modStorage(id)).archive, null);
  await fs.writeFile(download, 'wrong');
  await assert.rejects(manager.locateArchive(id, download), /differs/);
  assert.equal((await manager.modStorage(id)).archive, null);
  await fs.writeFile(download, archive);
  await manager.locateArchive(id, download);
  assert.deepEqual(await fs.readFile(download), archive);
  assert.equal(manager.mod(id).nexus, null);
  await manager.profileMod({ action: 'detach', modId: id, profile: other });
  const reopened = new Manager(manager.root);
  await reopened.init({});
  assert.equal(reopened.profile(reopened.state, other).mods.length, 0);
  assert.equal(reopened.profile(reopened.state, profile).mods[0].id, id);
  assert.deepEqual(await fs.readFile((await reopened.modStorage(id)).archive), archive);
  assert.equal(await fs.readFile(path.join(stored.folder, 'parts/Armor.partsbnd.dcx'), 'utf8'), 'A');
});

test('older imports verify contents before attaching a renamed download and retain manual links', async t => {
  const manager = await library(t);
  await manager.editNexus('link', ['0'], '8');
  const file = manager.at('other name.zip');
  await fs.writeFile(file, archive);
  const relative = 'parts/Armor.partsbnd.dcx';
  await manager.update(state => { state.mods[0].files = [relative]; });
  const pathToAsset = path.join(manager.modRoot('0'), relative);
  await fs.mkdir(path.dirname(pathToAsset), { recursive: true });
  await fs.writeFile(pathToAsset, 'X');
  await assert.rejects(manager.locateArchive('0', file), /differs/);
  assert.equal((await manager.modStorage('0')).archive, null);
  await fs.writeFile(pathToAsset, 'A');
  await manager.locateArchive('0', file);
  assert.deepEqual(manager.mod('0').nexus, { modId: '8' });
  assert.deepEqual(await fs.readFile((await manager.modStorage('0')).archive), archive);
  assert.equal(manager.mod('0').archiveMd5, createHash('md5').update(archive).digest('hex'));
});

test('folder and loose imports never offer archive actions, and archive paths stay in the library', async t => {
  const manager = await library(t);
  await manager.update(state => {
    state.mods[0].importedFolder = true;
    state.mods[1].archive = 'preset.ini';
  });
  for (const id of ['0', '1']) {
    assert.deepEqual(await manager.modStorage(id), { folder: manager.modRoot(id), archived: false });
    await assert.rejects(manager.locateArchive(id, manager.at('file.zip')), /original mod archive/);
  }
  await fs.mkdir(manager.archives);
  await fs.writeFile(manager.at('library', 'outside.zip'), archive);
  await manager.update(state => {
    state.mods[0].importedFolder = false;
    state.mods[0].originalArchive = '../outside.zip';
  });
  assert.equal((await manager.modStorage('0')).archive, null);
});

test('archive moves are verified, leave duplicates alone and preserve same-name files', async t => {
  const manager = await library(t);
  const file = path.join(path.dirname(manager.root), path.basename(manager.root) + '.zip');
  t.after(() => fs.rm(file, { force: true }));
  await fs.writeFile(file, archive);
  await fs.mkdir(manager.archives);
  const conflict = path.join(manager.archives, path.basename(file));
  await fs.writeFile(conflict, 'different');
  const imported = await manager.importMod(file, manager.state.active, { moveArchive: true });
  assert.deepEqual(imported.warnings, []);
  const item = manager.mod(imported.id);
  assert.deepEqual(await fs.readFile(path.join(manager.archives, item.originalArchive)), archive);
  assert.equal(item.originalArchive, path.parse(file).name + ' (2).zip');
  assert.equal(await fs.readFile(conflict, 'utf8'), 'different');
  assert.equal(await fs.readFile(path.join(manager.modRoot(item.id), item.files[0]), 'utf8'), 'A');
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  await fs.writeFile(file, archive);
  assert.ok((await manager.importMod(file, null, { moveArchive: true })).duplicate);
  assert.deepEqual(await fs.readFile(file), archive);
});

test('reimporting an identical download restores its archive without changing the loadout or removing the source', async t => {
  const manager = await library(t);
  const source = path.join(path.dirname(manager.root), path.basename(manager.root) + '.zip');
  t.after(() => fs.rm(source, { force: true }));
  await fs.writeFile(source, archive);
  const { id } = await manager.importMod(source, manager.state.active);
  const before = structuredClone(manager.state.profiles);
  await fs.unlink((await manager.modStorage(id)).archive);
  const result = await manager.importMod(source, manager.state.active, { moveArchive: true });
  assert.ok(result.duplicate && result.archiveRestored);
  assert.deepEqual(manager.state.profiles, before);
  assert.equal(manager.state.mods.length, 3);
  assert.deepEqual(await fs.readFile((await manager.modStorage(id)).archive), archive);
  assert.deepEqual(await fs.readFile(source), archive);
});

test('copy mode, invalid archives and failed database writes keep downloads in place', async t => {
  const manager = await library(t);
  const file = path.join(path.dirname(manager.root), path.basename(manager.root) + '.zip');
  t.after(() => fs.rm(file, { force: true }));
  await fs.writeFile(file, 'invalid');
  await assert.rejects(manager.importMod(file, null, { moveArchive: true }));
  assert.equal(await fs.readFile(file, 'utf8'), 'invalid');
  await fs.writeFile(file, archive);
  const failure = t.mock.method(manager, 'commit', async () => { throw Error('Save failed'); });
  await assert.rejects(manager.importMod(file, null, { moveArchive: true }), /Save failed/);
  assert.deepEqual(await fs.readFile(file), archive);
  failure.mock.restore();
  const imported = await manager.importMod(file, null, { moveArchive: false });
  assert.deepEqual(await fs.readFile(file), archive);
  assert.deepEqual(await fs.readFile(path.join(manager.archives, manager.mod(imported.id).originalArchive)), archive);
});

test('a legacy filename alone cannot trigger a lookup, identical extracted contents can', async t => {
  const manager = await library(t);
  const dir = manager.at('downloads');
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, grim), archive);
  await fs.mkdir(path.join(manager.modRoot('0'), 'parts'), { recursive: true });
  const relative = 'parts/Armor.partsbnd.dcx';
  const asset = path.join(manager.modRoot('0'), relative);
  await manager.update(state => { state.mods[0].files = [relative]; });
  const lookup = t.mock.method(globalThis, 'fetch', async () => Response.json([matched(120)]));
  await fs.writeFile(asset, 'B');
  await manager.scanArchives(dir, 'key');
  assert.equal(lookup.mock.callCount(), 0);
  await fs.writeFile(asset, 'A');
  assert.equal((await manager.scanArchives(dir, 'key')).verified, 1);
  assert.equal(lookup.mock.callCount(), 1);
  assert.deepEqual(await fs.readdir(manager.at('scratch')), []);
});

test('linked rows share one compact thumbnail and title across files, sessions and offline use', async t => {
  const manager = await library(t);
  const dir = manager.at('cache');
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('8.json')) {
      assert.equal(options.headers.apikey, 'test');
      return Response.json({ name: 'REVENANT', picture_url: 'https://staticdelivery.nexusmods.com/art.jpg' });
    }
    assert.equal(options.headers, undefined);
    return new Response('cover', { headers: { 'content-type': 'image/jpeg' } });
  });
  const cache = new nexus.PageCache(dir, cover => cover.startsWith('data:image/jpeg') ? 'small' : null);
  assert.equal(await cache.summary('', '8'), null);
  const first = await cache.summary('test', '8');
  assert.equal(first.name, 'REVENANT');
  assert.equal(first.thumbnail, 'small');
  assert.equal(first.cover, undefined);
  assert.deepEqual(await cache.summary('test', '8'), first);
  assert.deepEqual(await new nexus.PageCache(dir).summary('', '8'), first);
  assert.equal(fetch.mock.callCount(), 2);
});

test('resetting a custom name keeps the original variant and its link', async t => {
  const manager = await library(t);
  await manager.editNexus('link', ['0'], '8');
  await manager.renameMod('0', 'Custom');
  await manager.renameMod('0', 'Another');
  assert.equal(manager.mod('0').customName, true);
  await manager.renameMod('0', null);
  assert.equal(manager.mod('0').name, 'Grim');
  assert.equal(manager.mod('0').customName, false);
  assert.equal(manager.mod('0').nexus.modId, '8');
});

test('page cache keeps descriptions and artwork offline and never sends the key to the image host', async t => {
  const manager = await library(t);
  const dir = manager.at('cache');
  const cache = new nexus.PageCache(dir);
  const picture = 'https://staticdelivery.nexusmods.com/mods/1/images/8/hero.jpg';
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === picture) {
      assert.equal(options.headers, undefined);
      return new Response('image', { headers: { 'content-type': 'image/jpeg' } });
    }
    assert.equal(options.headers.apikey, 'secret');
    if (url.endsWith('eldenring.json')) return Response.json({ categories: [{ category_id: 2, name: 'Visuals' }] });
    return Response.json({ name: 'Pack', picture_url: picture, category_id: 2, description: '[b]Install[/b]' });
  });
  const page = await cache.get('secret', '8');
  assert.equal(page.category, 'Visuals');
  assert.equal(page.description, 'Install');
  assert.match(page.cover, /^data:image\/jpeg/);
  assert.equal((await cache.get('secret', '8')).name, 'Pack');
  assert.equal(fetch.mock.callCount(), 3);
  assert.ok(!fetch.mock.calls.some(call => call.arguments[0].endsWith('/files.json')));
  await assert.rejects(cache.get('', '8'), /Connect/);
  const file = path.join(dir, '8.json');
  assert.ok(!(await fs.readFile(file, 'utf8')).includes('secret'));
  await fs.writeFile(file, JSON.stringify({ ...page, saved: 0 }));
  fetch.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.equal((await new nexus.PageCache(dir).get('secret', '8')).stale, true);
});

test('two suggestions can share a page without claiming any installed file', async t => {
  const manager = await library(t);
  assert.deepEqual(manager.snapshot().mods.map(mod => mod.nexusSuggestion), ['8', '8']);
  await manager.editNexus('confirm', ['0', '1']);
  assert.deepEqual(manager.snapshot().mods.map(mod => mod.nexus), [{ modId: '8' }, { modId: '8' }]);
  assert.equal(manager.nexusMod({ modId: '8', fileId: '120' }), undefined);
  await manager.linkVerified('0', 'a'.repeat(32), { modId: '8', fileId: '120', version: '1.2.1' });
  assert.equal(manager.nexusMod({ modId: '8', fileId: '120' }).id, '0');
  assert.equal(manager.nexusMod({ modId: '8', fileId: '121' }), undefined);
  await manager.editNexus('link', ['0'], '8');
  assert.equal(manager.mod('0').nexus.version, '1.2.1');
  await manager.editNexus('link', ['0'], '8757');
  assert.deepEqual(manager.mod('0').nexus, { modId: '8757' });
  await assert.rejects(manager.linkVerified('0', 'a'.repeat(32), { modId: '8', fileId: '120' }), /existing link was kept/);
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
  await reopened.update(state => { state.mods[0].archiveMd5 = 'a'.repeat(32); });
  const lookup = t.mock.method(nexus, 'matchArchive', async () => ({ modId: '8', fileId: '120' }));
  await reopened.identifyArchives(['0'], 'test');
  assert.equal(lookup.mock.callCount(), 0);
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
