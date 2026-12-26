/**
 * Plain-text excerpt projection for hover cards / rail latest-activity lines.
 *
 * Kept free of React and agent-specific types so the prototype and the
 * production rail share one implementation. Markdown syntax is stripped while
 * identifier characters (`client_id`, `oauth-scope`) survive.
 */

export interface LatestMessageLike {
  role?: string;
  content?: string;
}

export const DEFAULT_PREVIEW_MAX_LENGTH = 160;

/** Reduce raw markdown-ish text to one readable, whitespace-collapsed line. */
export function toPlainPreview(
  content: string,
  maxLength: number = DEFAULT_PREVIEW_MAX_LENGTH,
): string {
  let text = content;
  // Drop fenced-code delimiters but retain the code text.
  text = text.replace(/```[^\n]*\n?/g, '').replace(/```/g, '');
  // Images vanish; links keep their label.
  text = text.replace(/!\[[^\]]*]\([^)]*\)/g, '');
  text = text.replace(/\[([^\]]+)]\([^)]*\)/g, '$1');
  // Line-leading heading / quote / bullet markers.
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s*>\s?/gm, '');
  text = text.replace(/^\s*[-*+]\s+/gm, '');
  // Bold/italic markers; single underscores survive (snake_case ids).
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1');
  text = text.replace(/[*`]/g, '').replace(/\|/g, ' ');
  const plain = text.replace(/\s+/g, ' ').trim();
  if (plain.length <= maxLength) return plain;
  return `${plain.slice(0, maxLength).trimEnd()}…`;
}

/**
 * Pick the newest message with real text. A pending user turn is still the
 * latest information when the assistant has not answered yet; once streaming
 * starts its growing content becomes the newest substantive excerpt.
 */
export function latestMessagePreview(messages: readonly LatestMessageLike[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const content = messages[index].content?.trim();
    if (content) return toPlainPreview(content);
  }
  return '';
}
