// Independent protobuf-wire oracle. This does not import generated bindings or
// production signing code. The seed is the public RFC 8032 test vector seed.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import fs from 'node:fs';

const seedHex = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
const key = createPrivateKey({
  key: Buffer.from(`302e020100300506032b657004220420${seedHex}`, 'hex'),
  format: 'der',
  type: 'pkcs8',
});
const publicKeyHex = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');

function varint(value) {
  let n = BigInt(value);
  const bytes = [];
  do {
    bytes.push(Number(n & 127n) | (n > 127n ? 128 : 0));
    n >>= 7n;
  } while (n > 0n);
  return Buffer.from(bytes);
}

function field(number, value, kind = 'string') {
  if (kind === 'uint64' || kind === 'int64') {
    return BigInt(value) === 0n ? Buffer.alloc(0) : Buffer.concat([varint(number * 8), varint(value)]);
  }
  const bytes = kind === 'bytes' ? Buffer.from(value, 'hex') : Buffer.from(value, 'utf8');
  return bytes.length === 0 ? Buffer.alloc(0) : Buffer.concat([varint(number * 8 + 2), varint(bytes.length), bytes]);
}

const zeros = '00'.repeat(32);
const ones = '01'.repeat(32);
const cases = [
  {
    name: 'genesis-default-sequence', type: 'EventHashInput',
    json: { federationId: 'FED', seq: '0', prevHash: Buffer.from(zeros, 'hex').toString('base64'), eventTypeName: 'FEDERATION_CREATED', payloadHash: Buffer.from(ones, 'hex').toString('base64') },
    fields: [[1, 'FED'], [2, '0', 'uint64'], [3, zeros, 'bytes'], [4, 'FEDERATION_CREATED'], [5, ones, 'bytes']],
  },
  {
    name: 'uint64-maximum', type: 'EventHashInput',
    json: { federationId: 'FED', seq: '18446744073709551615', prevHash: Buffer.from(zeros, 'hex').toString('base64'), eventTypeName: 'SEQUENCER_CHANGED', payloadHash: Buffer.from(ones, 'hex').toString('base64') },
    fields: [[1, 'FED'], [2, '18446744073709551615', 'uint64'], [3, zeros, 'bytes'], [4, 'SEQUENCER_CHANGED'], [5, ones, 'bytes']],
  },
  {
    name: 'unicode-actor', type: 'ActorSignatureInput',
    json: { federationId: 'FED', actorPtid: 'actor', actorFederatedHandle: '测试@example', eventTypeName: 'STATION_LEFT', payloadHash: Buffer.from(ones, 'hex').toString('base64'), timestampUnixMs: '1796630400000' },
    fields: [[1, 'FED'], [2, 'actor'], [3, '测试@example'], [4, 'STATION_LEFT'], [5, ones, 'bytes'], [6, '1796630400000', 'int64']],
  },
  {
    name: 'station-above-js-safe-integer', type: 'StationSignatureInput',
    json: { federationId: 'FED', stationPeerId: 'station', eventTypeName: 'SEQUENCER_CHANGED', payloadHash: Buffer.from(ones, 'hex').toString('base64'), seq: '9007199254740993', prevHash: Buffer.from(zeros, 'hex').toString('base64'), eventHash: Buffer.from(ones, 'hex').toString('base64') },
    fields: [[1, 'FED'], [2, 'station'], [3, 'SEQUENCER_CHANGED'], [4, ones, 'bytes'], [5, '9007199254740993', 'uint64'], [6, zeros, 'bytes'], [7, ones, 'bytes']],
  },
  {
    name: 'sequencer', type: 'SequencerSignatureInput',
    json: { federationId: 'FED', seq: '9007199254740993', eventHash: Buffer.from(ones, 'hex').toString('base64') },
    fields: [[1, 'FED'], [2, '9007199254740993', 'uint64'], [3, ones, 'bytes']],
  },
  {
    name: 'typed-payload-empty-reason', type: 'StationLeftPayload',
    json: { leavingStationPeerId: 'station', leavingActorPtid: 'actor', leavingActorFederatedHandle: 'actor@example', reason: '' },
    fields: [[1, 'station'], [2, 'actor'], [3, 'actor@example'], [4, '']],
  },
  {
    name: 'sequencer-successor-trust', type: 'SequencerChangedPayload',
    json: {
      oldSequencerStationPeerId: 'station-a', newSequencerStationPeerId: 'station-b',
      reason: 'handover', initiatedByActorPtid: 'actor-a', initiatedByActorFederatedHandle: 'a@example',
      newSequencerStationPublicKey: Buffer.from(publicKeyHex, 'hex').toString('base64'),
      newActorPtid: 'actor-b', newActorFederatedHandle: 'b@example',
      newActorSigningPublicKey: Buffer.from(ones, 'hex').toString('base64'),
    },
    fields: [[1, 'station-a'], [2, 'station-b'], [3, 'handover'], [4, 'actor-a'], [5, 'a@example'],
      [6, publicKeyHex, 'bytes'], [7, 'actor-b'], [8, 'b@example'], [9, ones, 'bytes']],
  },
];

const vectors = cases.map(({ fields, ...item }) => {
  const wire = Buffer.concat(fields.map(([number, value, kind]) => field(number, value, kind)));
  return {
    ...item,
    wireHex: wire.toString('hex'),
    sha256: createHash('sha256').update(wire).digest('hex'),
    signatureHex: sign(null, wire, key).toString('hex'),
  };
});
fs.writeFileSync(new URL('vectors.json', import.meta.url), `${JSON.stringify({ seedHex, publicKeyHex, vectors }, null, 2)}\n`);
