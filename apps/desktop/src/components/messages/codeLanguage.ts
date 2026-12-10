/**
 * Output-type classification for fenced code blocks.
 *
 * The markdown primitive gives every fence the same code chrome, while the
 * desktop host owns the action set. This mirrors the opencode contract: Copy
 * is universal, and execute/run actions opt in per language. A plain-text
 * fence (a poem, note, prose or .txt deliverable) is a document, not runnable
 * code, so it must never receive a "Run" action or code-specific labels.
 */

const RUNNABLE_LANGUAGES = new Set([
  // Shells and CLIs
  'bash', 'sh', 'shell', 'zsh', 'fish', 'console', 'terminal',
  'pwsh', 'powershell', 'ps1', 'bat', 'cmd',
  // Scripting and web runtimes
  'python', 'py', 'python3',
  'javascript', 'js', 'jsx', 'node', 'nodejs', 'mjs', 'cjs',
  'typescript', 'ts', 'tsx',
  // Systems and compiled languages
  'rust', 'rs', 'go', 'golang',
  'c', 'h', 'cpp', 'c++', 'cxx', 'hpp', 'csharp', 'cs', 'c#',
  'java', 'kotlin', 'kt', 'scala', 'groovy', 'swift',
  // Other language runtimes
  'ruby', 'rb', 'php', 'lua', 'perl', 'pl', 'r', 'dart',
  'elixir', 'ex', 'exs', 'clojure', 'clj', 'haskell', 'hs',
  'zig', 'nim', 'deno', 'bun',
]);

const TEXT_LANGUAGES = new Set([
  '', 'text', 'plaintext', 'plain-text', 'plain_text', 'txt',
  'markdown', 'md', 'mdx',
]);

/** Normalize a fence info string to its lowercased first token. */
export function normalizeCodeLanguage(language?: string | null): string {
  return (language ?? '').trim().toLowerCase().split(/\s+/)[0] ?? '';
}

/** Whether the fence is a programming/shell language the safe runner can act on. */
export function isRunnableCodeLanguage(language?: string | null): boolean {
  return RUNNABLE_LANGUAGES.has(normalizeCodeLanguage(language));
}

/** Whether the fence is plain prose/text/markdown rather than code. */
export function isTextLikeCodeLanguage(language?: string | null): boolean {
  return TEXT_LANGUAGES.has(normalizeCodeLanguage(language));
}
