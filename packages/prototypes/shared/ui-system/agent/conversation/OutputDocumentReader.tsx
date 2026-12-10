import { Markdown } from '@peers-touch/ui';
import { DocumentReaderSurface } from '@peers-touch/ui-composite/document-reader';
import { originalHtmlPreview } from '@peers-touch/client-chat-core/original-html-preview';
import { usePrefs } from '../../prefs';
import en from '../../../../../locales/en/chat.json';
import zh from '../../../../../locales/zh-CN/chat.json';
import type { OutputView } from './types';
import { outputOriginals } from './output-originals';

/** The original result prototype supplies sample bytes to the same product reader. */
export function OutputDocumentReader({ output }: { output: OutputView }) {
  const prefs = usePrefs(), copy: Record<string, string> = prefs.locale === 'en' ? en : zh;
  const translate = (key: string, values?: Record<string, number>) => {
    const text = copy[`chat.artifact.reader.${key}`] ?? key;
    return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''));
  };
  const language = output.presentation === 'html' ? 'html'
    : output.presentation === 'markdown' ? 'markdown'
      : output.mime === 'application/json' ? 'json'
        : output.mime === 'text/csv' ? 'csv' : output.presentation === 'code' ? 'typescript' : 'text';
  const original = outputOriginals(output);
  return <DocumentReaderSurface body={output.body ?? ''} name={output.name} language={language}
    bundle={original.bundle} resources={original.resources}
    renderHtmlPreview={originalHtmlPreview}
    t={translate}
    markdown={body => <Markdown content={body} features={{ math: true, footnotes: true, diagrams: true, alerts: true }} />} />;
}
