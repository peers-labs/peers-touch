// @ts-nocheck -- Vitest is supplied by the repository test runner.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { REACTION_PRESENTATIONS } from '@peers-touch/client-social-feed/reactions';

describe('Moment feed item', () => {
  it('routes every published image through the encrypted media renderer', () => {
    const contentSource = readFileSync(
      new URL('./MomentContent.tsx', import.meta.url),
      'utf8',
    );

    expect(contentSource).toContain('<MomentImage');
    expect(contentSource).toContain('attachment={images[0]}');
    expect(contentSource).toContain('attachment={image}');
    expect(contentSource).not.toContain(
      'src={images[0].thumbnailUrl || images[0].url}',
    );
    expect(contentSource).not.toContain(
      'src={image.thumbnailUrl || image.url}',
    );
  });

  it('places the trust line above body content like the mobile prototype', () => {
    const source = readFileSync(
      new URL('./MomentFeedItem.tsx', import.meta.url),
      'utf8',
    );
    const trustIndex = source.indexOf('className="moments-trust-meta"');
    const contentIndex = source.indexOf('<MomentContent post={post}');
    const reactionIndex = source.indexOf('<MomentReactionBar');

    expect(trustIndex).toBeGreaterThan(0);
    expect(contentIndex).toBeGreaterThan(trustIndex);
    expect(reactionIndex).toBeGreaterThan(contentIndex);
  });

  it('aligns image tiles with the prototype grid rhythm', () => {
    const styles = readFileSync(
      new URL('./Moments.css', import.meta.url),
      'utf8',
    );
    const singleBlock =
      styles.match(/\.moments-image--single\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const gridBlock =
      styles.match(/\.moments-image-grid\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    expect(singleBlock).toMatch(/aspect-ratio:\s*16 \/ 10/);
    expect(gridBlock).toMatch(/gap:\s*6px/);
    expect(gridBlock).not.toMatch(/max-width:/);
  });

  it('delegates comments, author delete, navigation, and media without mounting a composer', () => {
    const source = readFileSync(
      new URL('./MomentFeedItem.tsx', import.meta.url),
      'utf8',
    );
    const contentSource = readFileSync(
      new URL('./MomentContent.tsx', import.meta.url),
      'utf8',
    );

    expect(source).toContain('onOpenComments(post.id)');
    expect(source).toContain('onOpenAuthor?.(');
    expect(source).toContain(
      '<MomentContent post={post} onOpenMedia={onOpenMedia}',
    );
    expect(contentSource).toContain('onOpenMedia?.(');
    expect(source).toContain('onDelete(post.id)');

    // The legacy MomentActionsSheet was replaced by the shared Menu plus a
    // page-owned confirmation Dialog; the feed only delegates the outcome.
    expect(source).toContain('<Menu');
    expect(source).toContain("id: 'moment.delete'");
    expect(source).toContain("onActivate: () => setAction('delete')");
    expect(source).toContain("action === 'delete' && onDelete");
    expect(source).toContain('actionId="moment.delete-ok"');
    expect(source).toContain('actionId="moment.delete-cancel"');
    expect(source).not.toContain('MomentActionsSheet');
    expect(source).not.toContain("setActions('menu')");
    expect(source).toContain('<Share2');
    expect(source).toContain(
      'className="moments-action moments-action--share"',
    );
    expect(source).toContain('data-acceptance-id="social-share-open"');
    expect(source).toContain('<MomentOriginalLink');
    expect(contentSource).not.toContain('originalPostId');
    expect(source).not.toContain('moments-comment-input-row');
    expect(source).not.toContain('onOpenDetail');
  });

  it('keeps reaction and mutation feedback from changing article geometry', () => {
    const source = readFileSync(
      new URL('./MomentFeedItem.tsx', import.meta.url),
      'utf8',
    );
    const styles = readFileSync(
      new URL('./Moments.css', import.meta.url),
      'utf8',
    );
    expect(source).toContain('<MomentReactionBar');
    expect(source).toContain('execution: reactionBusy');
    expect(styles).toMatch(
      /\.moments-reaction-status\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?width:\s*1px;/,
    );
  });

  it('uses the prototype action cluster and inline comment control geometry', () => {
    const source = readFileSync(
      new URL('./MomentFeedItem.tsx', import.meta.url),
      'utf8',
    );
    const styles = readFileSync(
      new URL('./Moments.css', import.meta.url),
      'utf8',
    );

    expect(source).toContain('trailingAction={canShare');
    expect(styles).not.toContain('.moments-reaction-summary');
    expect(styles).not.toContain('.moments-action-group');
    expect(styles).toMatch(
      /\.moments-comments-section--inline[\s\S]*?margin-top:\s*8px;[\s\S]*?padding:\s*6px 0 0;/,
    );
    expect(styles).toMatch(
      /\.moments-comments-section \.moments-comment-input-field > input[\s\S]*?height:\s*38px;[\s\S]*?font-size:\s*13px;/,
    );
    expect(styles).toMatch(
      /\.moments-comments-section \.moments-comment-input-field > input[\s\S]*?border-radius:\s*10px;/,
    );
    expect(styles).toMatch(
      /\.moments-comments-section--inline \.moments-comments-input > button[\s\S]*?border-radius:\s*10px;/,
    );
    const inputBlock =
      styles.match(
        /\.moments-comments-section \.moments-comment-input-field > input\s*\{([\s\S]*?)\n\}/,
      )?.[1] ?? '';
    const sendBlock =
      styles.match(
        /\.moments-comments-section--inline \.moments-comments-input > button\s*\{([\s\S]*?)\n\}/,
      )?.[1] ?? '';
    expect(inputBlock).not.toMatch(/border-radius:\s*(?:50%|999px)/);
    expect(sendBlock).not.toMatch(/border-radius:\s*(?:50%|999px)/);
  });

  it('uses the Desktop reaction catalog and page-owned open state', () => {
    const source = readFileSync(
      new URL('./MomentFeedItem.tsx', import.meta.url),
      'utf8',
    );
    const pageSource = readFileSync(
      new URL('../MomentsPage.tsx', import.meta.url),
      'utf8',
    );

    expect(REACTION_PRESENTATIONS).toHaveLength(16);
    expect(new Set(REACTION_PRESENTATIONS.map(choice => choice.kind)).size).toBe(16);
    expect(source).toContain('pickerOpen={reactionPickerOpen}');
    expect(source).toContain('onPickerOpenChange={onReactionPickerOpenChange}');
    expect(source).toContain('onReact(post.id, Number(kind))');
    expect(source).not.toContain('const [showReactionPicker');
    expect(source).not.toMatch(
      /onToggleReaction=\{\([^)]*\) => \{[\s\S]*?onReactionPickerOpenChange\(false\)/,
    );
    expect(pageSource).toContain(
      'const [reactionPickerPostId, setReactionPickerPostId]',
    );
    expect(pageSource).toMatch(
      /reactionPickerOpen=\{\s*reactionPickerPostId === post\.id\s*\}/,
    );
    expect(source).not.toContain('PRIMARY_REACTION_KIND');
    expect(source).not.toContain('moments-reaction-tag');
  });
});
