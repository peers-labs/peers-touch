import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { verifyOriginalArtifact, exportOriginalArtifact, originalBundleSHA } from '../dist/originalArtifact.js';

Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
globalThis.window = new JSDOM('').window;
globalThis.document = window.document;
globalThis.fetch = () => { throw new Error('preview must not fetch any dependency'); };
const { originalHtmlPreview, ORIGINAL_HTML_POLICY } = await import('../dist/originalHtmlPreview.js');
const bytes = value => new TextEncoder().encode(value);
const sha = value => createHash('sha256').update(value).digest('hex');
const entry = bytes('<!doctype html><html><head><link rel="stylesheet" href="../assets/theme.css"><script src="../assets/logic.js"></script></head><body onclick="alert(1)"><h1>Original</h1><img src="../assets/logo.svg"><a href="https://example.com">Link</a></body></html>');
const css = bytes('@import "base.css";body{background-image:url(logo.svg)}');
const base = bytes('h1{color:rgb(10,20,30)}');
const svg = bytes('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>');
const js = bytes('window.originalScriptRan=true');
const resources = [
  ['assets/theme.css', 'text/css', css], ['assets/base.css', 'text/css', base],
  ['assets/logo.svg', 'image/svg+xml', svg], ['assets/logic.js', 'text/javascript', js],
].map(([path, mimeType, body]) => ({
  resource: { path, mimeType, name: path.split('/').pop(), size: BigInt(body.length),
    sha256: sha(body), stationObjectRef: `private/${path}` }, body,
}));
const bundle = { entryPath: 'pages/index.html', resources: resources.map(original => original.resource), sha256: '' };
const originalIdentity = JSON.stringify({
  Entry: bundle.entryPath, SHA: sha(entry), Resources: resources.map(({ resource: r }) => ({
    Path: r.path, MIME: r.mimeType, SHA: r.sha256, Size: Number(r.size),
  })),
});
bundle.sha256 = sha(originalIdentity);
assert.equal(await originalBundleSHA(sha(entry), bundle), bundle.sha256);
await verifyOriginalArtifact(entry, BigInt(entry.length), sha(entry), bundle, resources);
await assert.rejects(verifyOriginalArtifact(entry, BigInt(entry.length), sha(entry), bundle, resources.slice(1)), /BUNDLE/);
await assert.rejects(verifyOriginalArtifact(entry, BigInt(entry.length), sha(entry), bundle,
  resources.map((original, index) => index === 1 ? { ...original, body: bytes('changed CSS') } : original)), /INTEGRITY/);
await assert.rejects(verifyOriginalArtifact(entry, BigInt(entry.length), sha(entry),
  { ...bundle, resources: [...bundle.resources].reverse() }, resources), /DEPENDENCY/);
const rendered = originalHtmlPreview(new TextDecoder().decode(entry), bundle, resources);
assert.ok(rendered.startsWith(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${ORIGINAL_HTML_POLICY}">`));
assert.ok(rendered.includes('rgb(10,20,30)') || rendered.includes('data:text/css;base64,'));
assert.ok(rendered.includes('data:image/svg+xml;base64,'));
assert.ok(!rendered.includes('<script') && !rendered.includes('onclick') && !rendered.includes('https://example.com'));
assert.throws(() => originalHtmlPreview('<img src="https://example.com/leak">', bundle, resources), /EXTERNAL_RESOURCE/);
assert.throws(() => originalHtmlPreview('<link rel=stylesheet href="missing.css">', bundle, resources), /STYLESHEET/);
const blob = await exportOriginalArtifact(entry, BigInt(entry.length), sha(entry), 'text/html', bundle, resources);
const archive = new ZipReader(new Uint8ArrayReader(new Uint8Array(await blob.arrayBuffer())), { useWebWorkers: false });
try {
  const files = await archive.getEntries();
  assert.deepEqual(files.map(file => file.filename), [bundle.entryPath, ...resources.map(original => original.resource.path)]);
  for (const [path, original] of [[bundle.entryPath, entry], ...resources.map(original => [original.resource.path, original.body])]) {
    assert.deepEqual(await files.find(file => file.filename === path).getData(new Uint8ArrayWriter()), original);
  }
} finally { await archive.close(); window.close(); }
