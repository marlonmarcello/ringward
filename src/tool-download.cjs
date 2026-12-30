const { createWriteStream } = require('node:fs');
const { Transform, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

async function downloadTo(url, file, maxBytes, progress) {
  const remote = new URL(url);
  if (remote.protocol !== 'https:' || remote.username || remote.password) throw new Error('Invalid download address.');
  let response;
  try {
    response = await fetch(remote, { signal: AbortSignal.timeout(60 * 60 * 1000) });
  } catch {
    throw new Error('The download could not connect.');
  }
  if (!response.ok || !response.body || new URL(response.url).protocol !== 'https:') {
    await response.body?.cancel();
    throw new Error('Download failed (HTTP ' + response.status + ').');
  }
  const size = Number(response.headers.get('content-length')) || 0;
  if (size > maxBytes) {
    await response.body.cancel();
    throw new Error('The download exceeds the size limit.');
  }
  let received = 0;
  let last = 0;
  const counter = new Transform({
    transform(chunk, _, callback) {
      received += chunk.length;
      if (received > maxBytes) return callback(new Error('The download exceeds the size limit.'));
      if (Date.now() - last > 300) {
        last = Date.now();
        progress(size ? Math.min(received / size, 1) : null);
      }
      callback(null, chunk);
    }
  });
  try {
    await pipeline(Readable.fromWeb(response.body), counter, createWriteStream(file, { flags: 'wx' }));
  } catch (error) {
    throw new Error(error.message.includes('size limit') ? error.message : 'The download was interrupted.');
  }
}

module.exports = { downloadTo };
