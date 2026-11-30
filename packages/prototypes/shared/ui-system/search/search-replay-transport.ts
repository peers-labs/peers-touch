/** One explicit public-field transport; EvidenceStore still scans every value. */
import contract from './search-replay-transport.json';
import { checkInputBudget, ensure } from './search-replay-schema';

type JsonObject = Record<string, unknown>;
const fields = new Map(Object.entries(contract.fields));
const inverse = new Map([...fields].map(([model, wire]) => [wire, model]));
const [groupModel, groupWire] = contract.groupIdentity;

function project(value: unknown, encode: boolean, location = '', group = false): unknown {
  if (Array.isArray(value)) return value.map(item => project(item, encode, location, group));
  if (!value || typeof value !== 'object') return value;
  const mapping = encode ? fields : inverse;
  const reserved = encode ? inverse : fields;
  const result: JsonObject = {};
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined) continue; // Same absent-slot semantics as JSON.stringify.
    ensure(!reserved.has(key), 'INVALID_SEARCH_TRANSPORT', `reserved field ${key}`);
    let name = mapping.get(key) ?? key;
    if (group) {
      if (encode && key === groupModel) name = groupWire;
      if (!encode && key === groupWire) name = groupModel;
      ensure(encode || key !== groupModel, 'INVALID_SEARCH_TRANSPORT', 'unencoded group');
    }
    ensure(!Object.hasOwn(result, name), 'INVALID_SEARCH_TRANSPORT', `conflicting field ${name}`);
    if (mapping.has(key) || group && name !== key) {
      ensure(child === null || typeof child === 'string' && child !== '[REDACTED]',
        'INVALID_SEARCH_TRANSPORT', `non-text identifier ${key}`);
    }
    result[name] = project(child, encode, key, location === 'model' && key === 'groups');
  }
  return result;
}

/** Used by synthetic source fixtures and the Journey's transport producer. */
export function encodeSearchTransport(value: unknown): JsonObject {
  checkInputBudget(value);
  const result = { artifactKind: contract.artifactKind, payload: project(value, true) };
  checkInputBudget(result);
  return result;
}

/** Decode only after the caller has verified the exact persisted byte digest. */
export function decodeSearchTransport(value: unknown): JsonObject {
  checkInputBudget(value);
  ensure(value && typeof value === 'object' && !Array.isArray(value),
    'INVALID_SEARCH_TRANSPORT', 'envelope');
  const envelope = value as JsonObject;
  ensure(Object.keys(envelope).sort().join(',') === 'artifactKind,payload'
    && envelope.artifactKind === contract.artifactKind
    && envelope.payload && typeof envelope.payload === 'object' && !Array.isArray(envelope.payload),
  'INVALID_SEARCH_TRANSPORT', 'closed envelope');
  const result = project(envelope.payload, false) as JsonObject;
  checkInputBudget(result);
  return result;
}
