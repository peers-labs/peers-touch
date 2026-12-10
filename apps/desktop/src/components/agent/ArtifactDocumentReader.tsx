import { DocumentReaderSurface, type DocumentReaderProps } from '@peers-touch/ui-composite/document-reader';
import { originalHtmlPreview } from '@peers-touch/client-chat-core/original-html-preview';
import { useTranslation } from 'react-i18next';
import { LazyMarkdown } from '../LazyMarkdown';
import { artifactDocumentLanguage } from '../../services/artifactDocument';
import { selectedCodeLines } from '../../services/workspaceSource';
import type { WorkspaceLineSelection } from '../../services/agentAttachments';

/** Feed already authorized original bytes into the shared prototype/product reader. */
export function ArtifactDocumentReader({
  body, name, contentType, bundle, resources, onSelectionChange, range, editor,
}: Pick<DocumentReaderProps, 'body' | 'name' | 'bundle' | 'resources' | 'range' | 'editor'> & {
  contentType?: string;
  onSelectionChange?: (selection: WorkspaceLineSelection) => void;
}) {
  const { t } = useTranslation('chat');
  return <DocumentReaderSurface body={body} name={name} language={artifactDocumentLanguage(name, contentType)}
    bundle={bundle} resources={resources} range={range} editor={editor}
    renderHtmlPreview={originalHtmlPreview}
    t={(key, values) => t(`chat.artifact.reader.${key}`, values)}
    markdown={content => <LazyMarkdown content={content} />}
    onSourceSelection={(element, firstLine) => {
      const selected = selectedCodeLines(element);
      if (selected) onSelectionChange?.({
        startLine: selected.startLine + firstLine - 1, endLine: selected.endLine + firstLine - 1,
      });
    }} />;
}
