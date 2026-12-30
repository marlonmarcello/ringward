const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { downloadTo } = require('../src/tool-download.cjs');

test('tool installers download over HTTPS without Nexus credentials and enforce size limits', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ringward-tools-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'release.zip');
  const url = 'https://example.org/release.zip';
  const fetch = t.mock.method(globalThis, 'fetch', async (remote, options) => {
    assert.equal(remote.href, url);
    assert.equal(options.headers, undefined);
    const response = new Response('tool', { headers: { 'content-length': '4' } });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  });
  await assert.rejects(downloadTo('http://example.org/release.zip', file, 4), /Invalid download address/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(downloadTo(url, file, 3), /size limit/);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  await downloadTo(url, file, 4, fraction => assert.equal(fraction, 1));
  assert.equal(await fs.readFile(file, 'utf8'), 'tool');
});
