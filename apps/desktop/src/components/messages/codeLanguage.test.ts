import { describe, expect, it } from 'vitest';
import {
  isRunnableCodeLanguage,
  isTextLikeCodeLanguage,
  normalizeCodeLanguage,
} from './codeLanguage';

describe('code block output-type classification', () => {
  it('normalizes fence info strings to the first lowercased token', () => {
    expect(normalizeCodeLanguage('TypeScript TS')).toBe('typescript');
    expect(normalizeCodeLanguage('  Bash ')).toBe('bash');
    expect(normalizeCodeLanguage(undefined)).toBe('');
    expect(normalizeCodeLanguage(null)).toBe('');
  });

  it.each([
    'bash', 'sh', 'shell', 'zsh', 'console', 'powershell', 'pwsh',
    'python', 'py', 'python3', 'javascript', 'js', 'jsx', 'node',
    'typescript', 'ts', 'tsx', 'rust', 'rs', 'go', 'cpp', 'c++',
    'csharp', 'cs', 'java', 'kotlin', 'ruby', 'rb', 'php', 'swift',
  ])('treats %s as runnable code', (language) => {
    expect(isRunnableCodeLanguage(language)).toBe(true);
    expect(isTextLikeCodeLanguage(language)).toBe(false);
  });

  it.each(['', 'text', 'plaintext', 'plain-text', 'txt', 'markdown', 'md', 'mdx'])(
    'treats %j as text-like document output, not runnable code',
    (language) => {
      expect(isTextLikeCodeLanguage(language)).toBe(true);
      expect(isRunnableCodeLanguage(language)).toBe(false);
    },
  );

  it('does not offer Run for data formats or unknown languages', () => {
    for (const language of ['json', 'yaml', 'yml', 'toml', 'xml', 'csv', 'mermaid', 'plantuml', 'foo-lang']) {
      expect(isRunnableCodeLanguage(language)).toBe(false);
    }
  });
});
