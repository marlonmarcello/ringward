const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicWrite } = require('./platform.cjs');

const NEXUS = 'https://www.nexusmods.com/eldenring';
const API = 'https://api.nexusmods.com/v1';
const GAME = '/games/eldenring/mods';
const ID = /^[1-9][0-9]{0,14}$/;
const VERSION = require('../package.json').version;

function parseMod(value) {
  const text = String(value).trim();
  if (ID.test(text)) return text;
  const url = URL.parse(text);
  const match = url?.pathname.match(/^\/(?:games\/)?eldenring\/mods\/([1-9][0-9]{0,14})\/?$/);
  if (!match || !['https://www.nexusmods.com', 'https://nexusmods.com'].includes(url.origin) || url.username || url.password) {
    throw new Error('Enter an Elden Ring mod URL or Nexus mod ID.');
  }
  return match[1];
}

// Nexus archive names end in -modId-version-uploadTime. A version can span
// several hyphenated components, and numeric words in titles can mislead us.
function suggestion(mod) {
  if (mod.nexus || mod.nexusIgnored || mod.importedFolder) return null;
  const match = /^.+?-([1-9]\d{0,14})-(?:[a-z0-9._]+-){1,10}1\d{9}(?: \(\d+\))?\.(?:zip|7z|rar)$/i.exec(mod.archive);
  return match?.[1] ?? null;
}

async function api(key, route) {
  if (!key) throw new Error('Connect your Nexus account in Settings first.');
  let response;
  try {
    response = await fetch(API + route, {
      headers: { apikey: key, 'application-name': 'Ringward', 'application-version': VERSION },
      redirect: 'error', signal: AbortSignal.timeout(30_000)
    });
  } catch {
    throw new Error('Could not reach the Nexus Mods API.');
  }
  if (!response.ok) {
    if (response.status === 401) throw new Error('Nexus rejected the API key. Reconnect in Settings.');
    if (response.status === 429) throw new Error('Nexus API rate limit reached. Try again later.');
    throw Object.assign(new Error('Nexus Mods returned HTTP ' + response.status + '.'), { status: response.status });
  }
  return response.json();
}

async function account(key) {
  const user = await api(key, '/users/validate.json');
  if (!user.name || typeof user.is_premium !== 'boolean') throw new Error('Unexpected Nexus account response.');
  return { name: user.name, premium: Boolean(user.is_premium) };
}

function plainText(value) {
  return String(value || '').replace(/\[br\s*\/?\]|<br\s*\/?>/gi, '\n')
    .replace(/\[(img|youtube|video)(?:=[^\]]*)?\][\s\S]*?\[\/\1\]/gi, '')
    .replace(/\[\*\]/g, '• ').replace(/\[\/?(?:b|u|i|s|list|size|font|color|center|url|quote|spoiler)(?:=[^\]]*)?\]/gi, '')
    .replace(/\n{4,}/g, '\n\n').trim();
}

async function modDetails(key, input, categories = []) {
  const modId = parseMod(input);
  const mod = await api(key, GAME + '/' + modId + '.json');
  return {
    id: modId, name: mod.name, author: mod.author, summary: plainText(mod.summary),
    description: plainText(mod.description), version: mod.version, updated: mod.updated_time,
    downloads: mod.mod_downloads, endorsements: mod.endorsement_count, picture: mod.picture_url,
    category: categories.find(item => item.category_id === mod.category_id)?.name
  };
}

// Fetch artwork without credentials. The renderer accepts only local images and data URLs.
async function artwork(value) {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^(?:staticdelivery|static|images)\.nexusmods\.com$/.test(url.hostname)) return;
  const response = await fetch(url.href, { redirect: 'error', signal: AbortSignal.timeout(6000) });
  const mime = response.headers.get('content-type')?.split(';')[0];
  const max = 5 * 1024 ** 2;
  if (!response.ok || !/^image\/(jpeg|png|webp)$/.test(mime) || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    return;
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > max) return;
    chunks.push(chunk);
  }
  return 'data:' + mime + ';base64,' + Buffer.concat(chunks).toString('base64');
}

class PageCache {
  constructor(directory, thumbnail = () => undefined) {
    this.directory = directory;
    this.thumbnail = thumbnail;
  }

  async summary(key, input, page) {
    const id = parseMod(input);
    const file = path.join(this.directory, id + '-row.json');
    const saved = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);
    if (!page && saved?.id === id && (!key || Date.now() - saved.saved < 7 * 86400_000)) return saved;
    if (!page) {
      const cached = await fs.readFile(path.join(this.directory, id + '.json'), 'utf8').then(JSON.parse).catch(() => null);
      if (cached?.id === id && (!key || Date.now() - cached.saved < 7 * 86400_000)) page = cached;
      else if (key) {
        const mod = await api(key, GAME + '/' + id + '.json');
        page = { name: mod.name, picture: mod.picture_url, saved: Date.now() };
      } else return null;
    }
    const row = { id, name: page.name, saved: page.saved, picture: page.picture };
    if (saved?.picture === page.picture && saved?.thumbnail) row.thumbnail = saved.thumbnail;
    else {
      const cover = page.cover || (page.picture && await artwork(page.picture).catch(() => null));
      if (cover) row.thumbnail = this.thumbnail(cover);
    }
    try {
      await fs.mkdir(this.directory, { recursive: true });
      await atomicWrite(file, JSON.stringify(row));
    } catch { /* Metadata can still be shown without a writable cache. */ }
    return row;
  }

  async get(key, input) {
    if (!key) throw new Error('Connect your Nexus account in Settings first.');
    const id = parseMod(input);
    const file = path.join(this.directory, id + '.json');
    const cached = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);
    if (cached?.id === id && Date.now() - cached.saved < 5 * 60_000) return cached;
    let page;
    try {
      this.categories ??= api(key, '/games/eldenring.json').then(game => game.categories).catch(() => []);
      page = await modDetails(key, id, await this.categories);
    } catch (error) {
      if (cached?.id === id) return { ...cached, stale: true };
      throw error;
    }
    page.cover = (page.picture && page.picture === cached?.picture && cached.cover) ||
      await artwork(page.picture).catch(() => undefined);
    page.saved = Date.now();
    try {
      await fs.mkdir(this.directory, { recursive: true });
      await atomicWrite(file, JSON.stringify(page));
    } catch { /* A full or read-only cache should not prevent viewing a page. */ }
    return page;
  }
}

async function matchArchive(key, md5) {
  if (!/^[a-f0-9]{32}$/.test(md5)) throw new Error('No archive fingerprint available.');
  const results = await api(key, GAME + '/md5_search/' + md5 + '.json').catch(error => {
    if (error.status === 404) return [];
    throw error;
  });
  if (!Array.isArray(results) || results.length !== 1) {
    throw Object.assign(new Error('No unique file match on Nexus. You can still link the page manually.'), { noMatch: true });
  }
  const { mod, file_details: file } = results[0];
  const modId = String(mod?.mod_id);
  const fileId = String(file?.file_id);
  if (!ID.test(modId) || !ID.test(fileId) || (mod.domain_name && mod.domain_name !== 'eldenring')) {
    throw new Error('Nexus did not return a valid Elden Ring file.');
  }
  return { modId, fileId, version: file.version || '', fileName: file.name, name: mod.name, author: mod.author };
}

module.exports = { NEXUS, parseMod, suggestion, matchArchive, account, PageCache };
