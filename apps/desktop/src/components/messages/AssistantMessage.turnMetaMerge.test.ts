import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const here = new URL('.', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, here), 'utf8');

describe('assistant turn metadata merged into the disclosure line', () => {
  const assistant = read('./AssistantMessage.tsx');
  const ordered = read('./TurnOrderedReading.tsx');
  const presentation = read('./TurnPresentation.tsx');
  const chatCss = read('../../ui/chat.css');

  it('folds the identity head into the turn disclosure leading slot', () => {
    expect(assistant).toContain('metaLeading={mergeIdentityIntoTurn ? mergedLeading : undefined}');
    expect(assistant).toContain('{!mergeIdentityIntoTurn && identityHead}');
    expect(assistant).toContain('turnReadingHasProcess');
    expect(ordered).toContain('export function turnReadingHasProcess');
    expect(ordered).toContain('leading={mergedMeta}');
    expect(presentation).toContain('leading={props.leading}');
  });

  it('merges the failure title into the identity row and keeps model out of the head', () => {
    // Failure diagnostics join the same disclosure instead of a second bar.
    // The merged body skips the error block: the head already carries the title.
    expect(assistant).toContain('<DiagnosticsBody message={message} providerName={providerName} />');
    expect(assistant).toContain('<DiagnosticsBody message={message} providerName={providerName} hideError />');
    expect(assistant).toContain('sc-turn-record-error');
    expect(assistant).toContain('recordLabelOverride={errorTitle}');
    // The collapsed identity row no longer carries provider/model.
    expect(assistant).not.toContain('sc-assistant-message__model');
    // Model is rendered inside the expanded process record instead.
    expect(assistant).toContain('modelMeta={modelMetaNode}');
    expect(ordered).toContain('{modelMeta}');
  });

  it('keeps the merged metadata line on one row with prototype-quiet styling', () => {
    const mergedHead = chatCss.match(
      /\.sc-turn-transcript--merged-meta \.sc-assistant-message__head \{([^}]*)\}/,
    )?.[1] ?? '';
    // Identity/error content must not wrap: wrapping pushes the shared chevron
    // off the reading axis (the arrow overflow reported on real machines).
    expect(mergedHead).toContain('flex-wrap: nowrap');
    expect(mergedHead).not.toContain('flex-wrap: wrap');
    // Metadata rows read as quiet inline facts, not a spread definition table.
    expect(chatCss).toMatch(/\.sc-diag-row \{[^}]*justify-content: flex-start[^}]*flex-wrap: wrap/s);
    expect(chatCss).not.toMatch(/\.sc-diag-row \{[^}]*justify-content: space-between/s);
    // Message copy stays on the north-star ink token, not antd #080808.
    expect(chatCss).toMatch(/\.sc-assistant-message \{[^}]*color: var\(--pt-text\)/s);
  });

  it('keeps the merged identity avatar at the same size as the user tile', () => {
    // User feedback: the 16px merged avatar read as "小一圈" next to the 32px
    // user square; identity parity includes size, not only the primitive.
    expect(assistant).toContain('<AgentIconTile agent={activeAgent} size={CONVERSATION_USER_AVATAR_SIZE} />');
    expect(assistant).not.toContain('mergeIdentityIntoTurn ? 16 : 32');
  });

  it('does not override protected TurnTranscript internals from app CSS', () => {
    const mergedBlock = chatCss.slice(chatCss.indexOf('.sc-turn-transcript--merged-meta'));
    expect(mergedBlock).not.toContain('.pt-turn-transcript__');
  });
});
