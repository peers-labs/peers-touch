// @ts-nocheck -- Vitest is supplied by the repository test runner.

import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from '@bufbuild/protobuf';
import { mobileAuthScopeKey } from '../../features/auth/mobileAuthIdentity';
import { normalizePeerProfile } from '../../features/social/socialNormalizers';
import { useSocialStore } from '../../features/social/socialStore';
import {
  ImageAttachmentSchema,
  ImagePostSchema,
  PostSchema,
} from '../../gen/proto/domain/social/post_pb';

const composerMocks = vi.hoisted(() => ({
  draft: {
    draftRestored: false,
    hasDraft: false,
    draftPersisted: false,
    saveDraft: vi.fn(),
    persistDraftNow: vi.fn(async () => true),
    discardDraft: vi.fn(async () => true),
    restoreDraft: vi.fn(async () => null),
    retryPersistence: vi.fn(async () => true),
    saving: false,
    discarding: false,
    persistenceFailure: null,
  },
}));

vi.mock('../../app/mobileI18n', () => ({
  useMobileI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('../../app/lifecycle', () => ({
  useLifecycleKernel: () => ({ phase: 'ACTIVE' }),
}));

vi.mock('../../features/social/useMomentsDraft', () => ({
  useMomentsDraft: () => composerMocks.draft,
}));

import {
  canPublishMoment,
  createMomentComposerStyle,
  createRestoredMomentImages,
  hasAuthoritativeImageReadback,
  MomentComposer,
} from './MomentComposer';

const session = {
  stationPeerId: 'station-1',
  stationUrl: 'https://station.example',
  actorRef: { ptid: 'ptid:alice' },
  deviceId: 'device-1',
  sessionId: 'session-1',
  lifecycleGeneration: 1,
  authenticatedAt: 1,
};

function renderMomentComposer(): string {
  return renderToStaticMarkup(React.createElement(MomentComposer, {
    session,
    intents: {
      publishMoment: vi.fn(),
    },
    onPublished: vi.fn(),
    onClose: vi.fn(),
  }));
}

describe('Moment composer default audience', () => {
  const originalScope = useSocialStore.getState();

  function setSavedVisibility(defaultVisibility: string, owner = session) {
    useSocialStore.setState({
      authSession: owner,
      sessionKey: mobileAuthScopeKey(owner),
      currentUserProfile: normalizePeerProfile({ id: owner.actorRef.ptid, defaultVisibility }),
    });
  }

  afterEach(() => {
    useSocialStore.setState({
      authSession: originalScope.authSession,
      sessionKey: originalScope.sessionKey,
      currentUserProfile: originalScope.currentUserProfile,
    });
  });

  it.each([
    ['public', 'public'],
    ['followers', 'followers'],
    ['private', 'self'],
  ])('preselects the saved %s Actor Profile setting', (visibility, audience) => {
    setSavedVisibility(visibility);

    const markup = renderMomentComposer();

    expect(markup).toContain(`<strong>mobile.moments.audience.${audience}</strong>`);
    expect(markup).not.toMatch(/<textarea[^>]+disabled/);
  });

  it.each(['unlisted', '', 'unknown'])('requires a choice for an unsupported or missing setting (%s)', (visibility) => {
    setSavedVisibility(visibility);

    const markup = renderMomentComposer();

    expect(markup).toContain('<strong>mobile.moments.audience.select</strong>');
    expect(markup).not.toContain('mobile.moments.audience.publicDescription');
    expect(markup).toMatch(/<textarea[^>]+disabled/);
  });

  it.each([
    { ...session, stationPeerId: 'station-2' },
    { ...session, actorRef: { ptid: 'ptid:bob' } },
    { ...session, sessionId: 'session-2' },
  ])('does not use a profile from another auth scope (%j)', (owner) => {
    setSavedVisibility('public', owner);

    expect(renderMomentComposer()).toContain('<strong>mobile.moments.audience.select</strong>');
  });
});

describe('Moment composer media restoration', () => {
  beforeEach(() => {
    composerMocks.draft.draftRestored = false;
    composerMocks.draft.hasDraft = false;
    composerMocks.draft.draftPersisted = false;
    composerMocks.draft.saving = false;
    composerMocks.draft.discarding = false;
    composerMocks.draft.persistenceFailure = null;
    composerMocks.draft.saveDraft.mockClear();
    composerMocks.draft.persistDraftNow.mockClear();
    composerMocks.draft.discardDraft.mockClear();
    composerMocks.draft.restoreDraft.mockClear();
    composerMocks.draft.retryPersistence.mockClear();
  });

  it('restores uploaded references without retaining raw File objects', () => {
    const restored = createRestoredMomentImages([
      'cid:encrypted-image-1',
      'cid:encrypted-image-2',
    ]);

    expect(restored).toHaveLength(2);
    expect(restored.map((item) => item.persistedRef)).toEqual([
      'cid:encrypted-image-1',
      'cid:encrypted-image-2',
    ]);
    expect(restored.every((item) => item.source === 'restored-reference')).toBe(true);
    expect(restored.every((item) => !('file' in item))).toBe(true);
    expect(restored.every((item) => item.image === undefined)).toBe(true);
  });

  it('exposes authoritative draft persistence to native acceptance', () => {
    composerMocks.draft.draftPersisted = true;

    expect(renderMomentComposer()).toContain('data-draft-persisted="true"');
  });

  it('allows image-only publication after every upload completes', () => {
    expect(canPublishMoment('', 1, 0, 0, false, true)).toBe(true);
    expect(canPublishMoment('', 0, 0, 0, false, true)).toBe(false);
    expect(canPublishMoment('', 1, 1, 0, false, true)).toBe(false);
  });

  it('requires an explicit audience before publication', () => {
    expect(canPublishMoment('Ready to share', 0, 0, 0, false, false)).toBe(false);
  });

  it('requires every submitted image reference in the authoritative post', () => {
    const submitted = createRestoredMomentImages([
      'cid:encrypted-image-1',
      'cid:encrypted-image-2',
    ]);
    const post = create(PostSchema, {
      content: {
        case: 'imagePost',
        value: create(ImagePostSchema, {
          text: '',
          images: [
            create(ImageAttachmentSchema, {
              id: 'cid:encrypted-image-1',
              url: 'cid:encrypted-image-1',
            }),
            create(ImageAttachmentSchema, {
              id: 'cid:encrypted-image-2',
              url: 'cid:encrypted-image-2',
            }),
          ],
        }),
      },
    });

    expect(hasAuthoritativeImageReadback(post, submitted)).toBe(true);
    expect(hasAuthoritativeImageReadback(
      create(PostSchema, {
        content: {
          case: 'imagePost',
          value: create(ImagePostSchema, {
            text: '',
            images: post.content.case === 'imagePost'
              ? post.content.value.images.slice(0, 1)
              : [],
          }),
        },
      }),
      submitted,
    )).toBe(false);
  });

  it('keeps a persistence failure visible with local retry', () => {
    composerMocks.draft.hasDraft = true;
    composerMocks.draft.persistenceFailure = {
      operation: 'save',
      message: 'draft store unavailable',
    };

    const markup = renderMomentComposer();

    expect(markup).toContain('data-draft-failure="save"');
    expect(markup).toContain('draft store unavailable');
    expect(markup).toContain('common.action.retry');
  });

  it('restores a draft without adding prototype-external chrome', () => {
    composerMocks.draft.draftRestored = true;
    composerMocks.draft.hasDraft = true;

    const markup = renderMomentComposer();

    expect(markup).not.toContain('moments.composer-draft-restored');
    expect(markup).not.toContain('mobile.moments.composer.discardDraft');
  });

  it('requires durable draft persistence before starting publication', () => {
    const source = readFileSync(
      new URL('./MomentComposer.tsx', import.meta.url),
      'utf8',
    );
    const persistIndex = source.indexOf('await persistDraftNow(');
    const publishIndex = source.indexOf('await intents.publishMoment(');

    expect(persistIndex).toBeGreaterThan(-1);
    expect(publishIndex).toBeGreaterThan(persistIndex);
    expect(source).toContain('if (removed) completePublishedMoment()');
  });

  it('persists the draft before backdrop dismissal and clears explicitly', () => {
    const source = readFileSync(
      new URL('./MomentComposer.tsx', import.meta.url),
      'utf8',
    );
    const closeHandler = source.slice(
      source.indexOf('const handleClose = useCallback'),
      source.indexOf('const handleClear = useCallback'),
    );

    expect(closeHandler.indexOf('await persistDraftNow(')).toBeGreaterThan(-1);
    expect(closeHandler.indexOf('onClose()')).toBeGreaterThan(
      closeHandler.indexOf('await persistDraftNow('),
    );
    expect(source).toContain(
      'onPointerDown={(event) => {',
    );
    expect(source).toContain(
      'if (event.target === event.currentTarget) void handleClose();',
    );
    expect(source).toContain('void restoreDraft().catch(() => undefined)');
    expect(source).toContain('data-acceptance-id="social-composer-clear"');
    expect(source).toContain('if (!await discardDraft()) return;');
    expect(source).toContain(
      "notifySuccess(t('mobile.moments.composer.draftCleared'))",
    );
  });

  it('keeps Moments authoring on the opaque native media path', () => {
    const source = readFileSync(
      new URL('./MomentComposer.tsx', import.meta.url),
      'utf8',
    );

    expect(source).toContain('pickNativeMedia({');
    expect(source).toContain('uploadNativeMomentMedia({');
    expect(source).toContain('discardNativeMomentMedia({');
    expect(source.indexOf('uploadNativeMomentMedia({'))
      .toBeLessThan(source.indexOf('await intents.publishMoment('));
    expect(source).not.toContain('type="file"');
    expect(source).not.toContain('URL.createObjectURL');
    expect(source).not.toContain('uploadMobileMomentImage');
    expect(source).not.toContain('body_bytes');
  });

  it('uses the complete generated Audience and one canonical publish intent', () => {
    const source = readFileSync(
      new URL('./MomentComposer.tsx', import.meta.url),
      'utf8',
    );
    const targetSource = readFileSync(
      new URL('./MomentAudienceTargetPicker.tsx', import.meta.url),
      'utf8',
    );

    expect(source).toContain('VISIBLE_SOCIAL_AUDIENCE_CHOICES.map');
    expect(source).toContain("choice.id !== 'DIRECT'");
    expect(source).toContain('isMomentAudienceTargetChoice(option.id)');
    expect(source).toContain('<MomentAudienceTargetPicker');
    expect(source).toContain('onDismiss={() => setTargetAudienceChoice(null)}');
    expect(source).not.toContain('if (targetAudienceChoice) {');
    expect(targetSource).toContain("choice === 'CIRCLE'");
    expect(targetSource).toContain("choice === 'GROUP'");
    expect(targetSource).toContain("choice === 'CUSTOM_ALLOW'");
    expect(targetSource).toContain("choice === 'CUSTOM_DENY'");
    expect(targetSource).toContain("if (choice === 'CIRCLE') void refreshCircles()");
    expect(targetSource).toContain("searchPeople(trimmed, { kind: 'federation', federationId })");
    expect(targetSource).toContain(
      'className="moments-sheet-backdrop moments-audience-target-backdrop"',
    );
    expect(targetSource).toContain(
      'className="moments-bottom-sheet moment-audience-target-sheet"',
    );
    expect(targetSource).not.toContain('ArrowLeft');
    expect(source).toContain('persistDraftNow(text, audience,');
    expect(source).toContain('privateFiles: privateFiles.filter');
    expect(source).not.toContain('AUDIENCE_OPTIONS');
    expect(source).not.toContain('publishPublic');
    expect(source).not.toContain('<Select');
    expect(source).not.toContain('<Input');
  });

  it('renders authoring and Audience as selected-only bottom sheets', () => {
    const markup = renderMomentComposer();

    expect(markup).toContain(
      'class="moments-sheet-backdrop moments-composer-backdrop moment-composer-overlay"',
    );
    expect(markup).toContain('moment-composer-surface');
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('data-acceptance-id="social-composer-media-add"');
    expect(markup).toContain('data-acceptance-id="social-audience-select"');
    expect(markup).not.toContain('data-audience-option="DIRECT"');
  });

  it('opens native media only from the explicit composer image slot', () => {
    const source = readFileSync(
      new URL('./MomentComposer.tsx', import.meta.url),
      'utf8',
    );
    const styles = readFileSync(
      new URL('./MomentComposer.css', import.meta.url),
      'utf8',
    );
    // The body field composes the shared @peers-touch/ui TextArea (which
    // renders a native <textarea>); accept either source spelling.
    const inputIndex = Math.max(source.indexOf('<TextArea'), source.indexOf('<textarea'));
    const mediaIndex = source.indexOf('className="moment-composer-media"');
    const audienceIndex = source.indexOf(
      'data-acceptance-id="social-audience-select"',
    );

    expect(inputIndex).toBeGreaterThan(-1);
    expect(mediaIndex).toBeGreaterThan(inputIndex);
    expect(audienceIndex).toBeGreaterThan(inputIndex);
    expect(audienceIndex).toBeGreaterThan(mediaIndex);
    expect(source).not.toContain('<Input.TextArea');
    expect(source).not.toContain('moments-composer-actions');
    expect(source.indexOf('leadingAccessory={<>')).toBeGreaterThan(inputIndex);
    expect(source.indexOf('data-acceptance-id="social-composer-media-add"')).toBeLessThan(mediaIndex);
    expect(source).toContain('onActivate={() => void handlePickImages()}');
    expect(source).not.toContain('moments-draft-banner');
    expect(source).not.toContain('pickOnOpen');
    expect(source).not.toContain('initialPickStartedRef');
    expect(styles).toContain('.moment-composer-field {');
    expect(styles).toContain(
      '--moment-composer-keyboard-overlap: 0px;',
    );
    expect(styles).toContain(
      'var(--moment-composer-keyboard-overlap)',
    );
    expect(styles).toContain(
      '.moment-composer-header > button.primary {',
    );
    expect(styles).toContain(
      '.moment-composer-audience-row {',
    );
    expect(styles).toContain(
      'min-height: 42px;',
    );
    expect(styles).toContain('height: min(400px, 100%);');
    expect(styles).not.toContain('.moment-composer-media-add {');
    expect(styles).toContain('--moment-primary: var(--pt-accent, #2f6a50);');
    expect(styles).not.toContain('#6366f1');
    expect(styles).toContain('.moment-audience-target-sheet {');
    expect(styles).toContain('height: min(560px, 72%);');
    expect(styles).toContain('.moment-audience-target-list button {');
    expect(styles).not.toContain('.moments-audience-target .ant-select');
  });

  it('projects visual keyboard overlap through one sheet variable', () => {
    expect(createMomentComposerStyle(0)).toEqual({
      '--moment-composer-keyboard-overlap': '0px',
    });
    expect(createMomentComposerStyle(318)).toEqual({
      '--moment-composer-keyboard-overlap': '318px',
    });
  });

  it('restores a staged handle without treating it as a preview URL', () => {
    const ref = 'native-moment-v1:original-handle:attachment-1:image%2Fpng';
    const item = createRestoredMomentImages([ref])[0];
    expect(item.persistedRef).toBe(ref);
    expect(item.stagedHandle).toEqual({ handle: 'original-handle', mimeType: 'image/png' });
    expect(item).not.toHaveProperty('previewUrl');
  });
});
