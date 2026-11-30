import { describe, expect, it } from 'vitest';
import { admitPresentation, admitReplay, diagnosticPresentation, ReplayAdmissionError } from './search-replay';
import { artifactRefSchema } from './search-replay-schema';
import { readBoundedBytes } from './search-replay-loader';
import { searchReplayDemo } from './search-replay-demo';
import { supportsSettingsDestination } from '../settings/SettingsFeature';
import type { PrototypeSearchDemo } from './search-replay.types';

const fresh = (): PrototypeSearchDemo => JSON.parse(JSON.stringify(searchReplayDemo()));

describe('Portal admission counterexamples (unit fixtures, no native evidence)', () => {
  it('admits the explicitly labelled ordinary design specimen', () => {
    expect(admitReplay(fresh()).frames.length).toBe(6);
  });
  const mutations: [string, (input: PrototypeSearchDemo) => void][] = [
    ['missing target', input => { input.frames[0].targets.pop(); }],
    ['wrong actor', input => { input.objects[0].actorId = ''; }],
    ['missing message', input => { input.objects[0].messages.splice(0, 1); }],
    ['missing reply', input => { input.objects[0].threads = {}; }],
    ['duplicate row', input => { input.frames[0].presentation.model.groups[0].rows.push(input.frames[0].presentation.model.groups[0].rows[0]); }],
    ['duplicate object', input => { input.objects.push(input.objects[0]); }],
    ['duplicate conversation', input => { input.objects.push({ ...input.objects[0], objectKey: 'second' }); }],
    ['unknown owner', input => { Object.assign(input.objects[0], { kind: 'social' }); }],
    ['unknown conversation kind', input => { Object.assign(input.objects[0].conversation, { kind: 42 }); }],
    ['object-valued conversation name', input => { Object.assign(input.objects[0].conversation, { name: {} }); }],
    ['unknown member role', input => { Object.assign(input.objects[0].conversation, { members: [{ name: 'member', tone: '#000', role: 'alien' }] }); }],
    ['unknown message field', input => { Object.assign(input.objects[0].messages[0], { extra: true }); }],
    ['invalid replyTo', input => { Object.assign(input.objects[0].messages[0], { replyTo: { who: {}, text: 'text' } }); }],
    ['unknown message status', input => { Object.assign(input.objects[0].messages[0], { status: 'alien' }); }],
    ['invalid timestamp', input => { input.objects[0].messages[0].ts = Number.NaN; }],
    ['unknown destination kind', input => { Object.assign(input.frames[0].targets[0].destination, { kind: 'person' }); }],
    ['empty message anchor', input => { Object.assign(input.frames[0].targets[0].destination, { messageId: '' }); }],
    ['cross-variant destination', input => { Object.assign(input.frames[0].targets[0].destination, { rootId: 'unexpected' }); }],
    ['cross frame', input => { input.frames[0].targets[0].frameId = input.frames[1].id; }],
    ['null filter', input => { input.frames[0].presentation.model.filters = [null as never]; }],
    ['unknown presentation field', input => { Object.assign(input.frames[0].presentation.model, { callback: 'unexpected' }); }],
    ['invalid info', input => { input.frames[0].presentation.model.info = { title: 'info', sections: [null as never] }; }],
    ['escaped CSS resource', input => { input.frames[0].presentation.theme['--pt-overlay'] = 'u\\72 l(https://invalid.example/never-fetched)'; }],
    ['unknown CSS function', input => { input.frames[0].presentation.theme['--pt-overlay'] = 'image-set("https://invalid.example/never-fetched")'; }],
    ['unbounded text', input => { input.objects[0].messages[0].text = 'x'.repeat(65537); }],
    ['unknown intent', input => { Object.assign(input.transitions[0].intent, { kind: 'unknown' }); }],
    ['unadmitted recorded draft', input => { Object.assign(input.transitions[0].intent, { kind: 'query', value: 'draft', admitted: false }); }],
    ['extra intent field', input => { Object.assign(input.transitions[0].intent, { extra: true }); }],
    ['continuation mismatch', input => { Object.assign(input.transitions[0].intent, { continuation: 'other' }); }],
    ['duplicate intent', input => { input.transitions.push({ ...input.transitions[0], id: 'other' }); }],
    ['wrong generation', input => { input.transitions[0].generation++; }],
    ['stale source revision', input => { input.transitions[0].fromFrameRevision++; }],
    ['legacy frame session', input => { Object.assign(input.frames[1], { querySessionId: 'invented' }); }],
    ['legacy response session', input => { Object.assign(input.transitions[0], { responseQuerySessionId: 'invented' }); }],
    ['wrong response query', input => { input.frames[1].presentation.model.query = 'unrelated'; }],
    ['wrong filter response query', input => {
      input.transitions[0].intent = { kind: 'filter', filterId: 'messages' };
      input.frames[1].presentation.model.filters.forEach(filter => { filter.active = filter.id === 'messages'; });
      input.frames[1].presentation.model.query = 'unrelated';
    }],
    ['wrong filter response selection', input => {
      input.transitions[0].intent = { kind: 'filter', filterId: 'messages' };
    }],
    ['ambiguous filter response selection', input => {
      input.transitions[0].intent = { kind: 'filter', filterId: 'messages' };
      input.frames[1].presentation.model.filters.forEach(filter => { filter.active = true; });
    }],
    ['duplicate response frame', input => { input.transitions[0].frameIds.push(input.frames[1].id); }],
    ['invalid frame revision', input => { input.frames[1].revision = -1; }],
  ];
  it.each(mutations)('rejects %s before Feature installation', (_, mutate) => {
    const input = fresh(); mutate(input);
    expect(() => admitReplay(input)).toThrow(ReplayAdmissionError);
  });
  it.each([null, {}, 'not-a-ref', { artifactKind: 'acceptance-artifact-ref' }])(
    'rejects a malformed required ArtifactRef slot %j', value => {
      expect(() => artifactRefSchema(value, 'required-reference-slot')).toThrow(ReplayAdmissionError);
    });
  it('uses the Settings owner group/section pairs', () => {
    expect(supportsSettingsDestination('ai', 'cron')).toBe(true);
    expect(supportsSettingsDestination('advanced', 'cron')).toBe(false);
    expect(supportsSettingsDestination('general', 'unrecognized')).toBe(false);
  });
  it('projects native observer metadata without changing its input or opaque row identity', () => {
    const raw = {
      ...fresh().frames[0].presentation,
      geometry: { diagnostic: true }, accessibleNames: ['observer metadata'],
    };
    Object.assign(raw.model, { emptyTitleKey: '', recentItems: null });
    Object.assign(raw.model.groups[0], { groupId: raw.model.groups[0].key });
    delete (raw.model.groups[0] as { key?: string }).key;
    Object.assign(raw.model.groups[0].rows[0], { resource: null });
    const before = JSON.stringify(raw);
    const presentation = diagnosticPresentation(raw);
    admitPresentation(presentation);
    expect(presentation.model.groups[0].rows[0].rowKey).toBe('demo-opaque-row-0');
    expect(presentation.model.groups[0].key).toBe('message');
    expect(presentation.model.recentItems).toBeUndefined();
    expect(JSON.stringify(raw)).toBe(before);
    expect(() => admitReplay(raw)).toThrow(ReplayAdmissionError);
  });
  it('stops reading a chunked body when actual bytes exceed the budget', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(8)); controller.enqueue(new Uint8Array(8)); },
      cancel() { cancelled = true; },
    });
    await expect(readBoundedBytes(new Response(stream), 10)).rejects.toThrow('OVER_BUDGET');
    expect(cancelled).toBe(true);
  });
  it('bounds bytes even when the advertised size is too small', async () => {
    const response = new Response(new Uint8Array(20), { headers: { 'content-length': '2' } });
    await expect(readBoundedBytes(response, 10)).rejects.toThrow('OVER_BUDGET');
  });
});
