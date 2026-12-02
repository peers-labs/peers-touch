import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { loadChatAudioBlob } from '../dist/attachmentPreview.js';

const url = 'chat-file://localhost/01ARZ3NDEKTSV4RRFFQ69G5FAV';
const maxRead = 8 * 1024 * 1024;

test('audio preserves exact authorized bytes and MIME across native read boundaries', async () => {
  const bytes = new Uint8Array(maxRead + 17).fill(43);
  bytes[0] = 17;
  bytes[maxRead] = 29;
  const ranges = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (source, request) => {
    assert.equal(source, url);
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(request.headers.Range);
    ranges.push([+a, +b]);
    return new Response(bytes.slice(+a, +b + 1), {
      status: 206, headers: { 'content-range': `bytes ${a}-${b}/${bytes.length}` },
    });
  };
  try {
    const blob = await loadChatAudioBlob(url, bytes.length, 'audio/mp4', new AbortController().signal);
    assert.equal(blob.type, 'audio/mp4');
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);
    assert.deepEqual(ranges, [[0, maxRead - 1], [maxRead, bytes.length - 1]]);
  } finally {
    globalThis.fetch = original;
  }
});

test('audio cannot accept bytes from a stale range or a truncated grant', async () => {
  const original = globalThis.fetch;
  try {
    for (const headers of [
      { 'content-range': 'bytes 0-2/4' },
      { 'content-range': 'bytes 0-3/4' },
    ]) {
      globalThis.fetch = async () => new Response(new Uint8Array(3), { status: 206, headers });
      await assert.rejects(
        loadChatAudioBlob(url, 4, 'audio/mp4', new AbortController().signal),
        /FILE_RANGE_IDENTITY_MISMATCH|FILE_PREVIEW_INCOMPLETE/,
      );
    }
  } finally {
    globalThis.fetch = original;
  }
});

test('suspended audio aborts before reading another native chunk', async () => {
  const original = globalThis.fetch;
  const abort = new AbortController();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    abort.abort();
    return new Response(new Uint8Array(maxRead), {
      status: 206, headers: { 'content-range': `bytes 0-${maxRead - 1}/${maxRead + 1}` },
    });
  };
  try {
    await assert.rejects(loadChatAudioBlob(url, maxRead + 1, 'audio/mp4', abort.signal), {
      name: 'AbortError',
    });
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test('audio rejects non-audio media and non-grant origins before fetching', async () => {
  const abort = new AbortController();
  await assert.rejects(loadChatAudioBlob(url, 4, 'text/html', abort.signal), /FILE_ASSET_INVALID/);
  await assert.rejects(loadChatAudioBlob(url, 0, 'audio/mp4', abort.signal), /FILE_ASSET_INVALID/);
  await assert.rejects(
    loadChatAudioBlob('https://example.org/audio.m4a', 4, 'audio/mp4', abort.signal),
    /FILE_ASSET_INVALID/,
  );
});

test('Mobile policy permits its locally resolved audio Blob', () => {
  const config = JSON.parse(fs.readFileSync(
    new URL('../../../apps/mobile/src-tauri/tauri.conf.json', import.meta.url), 'utf8',
  ));
  const directives = new Map(config.app.security.csp.split(';').map(value => {
    const [name, ...sources] = value.trim().split(/\s+/);
    return [name, sources];
  }));
  assert.ok(directives.get('media-src').includes('blob:'));
  assert.ok(directives.get('connect-src').includes('chat-file:'));
});
