import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GENERATED_COMPOSITE_RUNTIME_KINDS,
  GENERATED_EXTENSIBILITY_ERROR_CODES,
  GENERATED_PLUGIN_TYPES,
  GENERATED_RUNTIME_KINDS,
} from './generated-contract';

// The generator is the authority; this test cross-checks the committed
// projection against the canonical schema/proto so a stale generated file is
// caught even if the Python conformance gate is not run locally.
const repoRoot = resolve(process.cwd(), '../../../../');
const schemaPath = resolve(repoRoot, 'model/domain/extensibility/schema/plugin.schema.json');
const protoPath = resolve(repoRoot, 'model/domain/extensibility/plugin_errors.proto');

describe('generated contract projection', () => {
  it('projects every schema plugin type', () => {
    if (!existsSync(schemaPath)) return; // external checkout layout guard
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
    expect([...GENERATED_PLUGIN_TYPES]).toEqual(schema.properties.type.enum);
  });

  it('projects schema runtime kinds', () => {
    if (!existsSync(schemaPath)) return;
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
    expect([...GENERATED_RUNTIME_KINDS]).toEqual(schema.properties.runtime.properties.kind.enum);
  });

  it('projects the D16 composite runtime kinds including D17 backends', () => {
    if (!existsSync(schemaPath)) return;
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
    expect([...GENERATED_COMPOSITE_RUNTIME_KINDS]).toEqual(
      schema.properties.runtimes.items.properties.kind.enum,
    );
    // The process/sidecar/remote vocabulary is what D17 backends and the
    // runtime supervisor actually emit; it must not be dropped by projection.
    expect(GENERATED_COMPOSITE_RUNTIME_KINDS).toContain('process');
    expect(GENERATED_COMPOSITE_RUNTIME_KINDS).toContain('sidecar');
    expect(GENERATED_COMPOSITE_RUNTIME_KINDS).toContain('remote');
  });

  it('projects the 11xxx error codes from the proto', () => {
    if (!existsSync(protoPath)) return;
    const proto = readFileSync(protoPath, 'utf8');
    const numbers = [...proto.matchAll(/EXTENSIBILITY_ERROR_[A-Z0-9_]+\s*=\s*(\d+)\s*;/g)]
      .map((m) => Number(m[1]))
      .filter((n) => n !== 0);
    const projected = Object.values(GENERATED_EXTENSIBILITY_ERROR_CODES);
    expect(projected.sort((a, b) => a - b)).toEqual(numbers.sort((a, b) => a - b));
    expect(GENERATED_EXTENSIBILITY_ERROR_CODES.RateLimited).toBe(11016);
  });
});
