import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const app = path.join(root, 'apps/desktop');
const require = createRequire(path.join(app, 'package.json'));
const ts = require('typescript');
const { fromJson, fromBinary, toBinary } = require('@bufbuild/protobuf');
const cacheRoot = path.join(app, 'node_modules/.cache');
await fs.mkdir(cacheRoot, { recursive: true });
const cache = await fs.mkdtemp(path.join(cacheRoot, 'federation-conformance-'));
try {
  const source = await fs.readFile(path.join(app, 'src/gen/proto/domain/federation/federation_ledger_pb.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
  const target = path.join(cache, 'ledger.mjs');
  await fs.writeFile(target, compiled.outputText);
  const schemas = await import(pathToFileURL(target).href);
  const fixtures = JSON.parse(await fs.readFile(new URL('vectors.json', import.meta.url), 'utf8'));
  const publicKey = createPublicKey({
    key: Buffer.from(`302a300506032b6570032100${fixtures.publicKeyHex}`, 'hex'), type: 'spki', format: 'der',
  });
  for (const vector of fixtures.vectors) {
    const schema = schemas[`${vector.type}Schema`];
    assert.ok(schema, vector.type);
    const wire = Buffer.from(toBinary(schema, fromJson(schema, vector.json)));
    assert.equal(wire.toString('hex'), vector.wireHex, vector.name);
    assert.equal(createHash('sha256').update(wire).digest('hex'), vector.sha256, vector.name);
    assert.equal(verify(null, wire, publicKey, Buffer.from(vector.signatureHex, 'hex')), true, vector.name);
    const roundtrip = toBinary(schema, fromBinary(schema, wire));
    assert.equal(Buffer.from(roundtrip).toString('hex'), vector.wireHex, vector.name);
  }
  process.stdout.write(`TypeScript generated proto: ${fixtures.vectors.length} conformance vectors passed\n`);
} finally {
  await fs.rm(cache, { recursive: true, force: true });
}
