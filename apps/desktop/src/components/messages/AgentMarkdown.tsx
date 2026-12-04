import type { MarkdownProps } from '@peers-touch/ui';
import { LazyMarkdown } from '../LazyMarkdown';
import { openAgentBrowserLocation } from '../../services/workbenchLocations';

export function AgentMarkdown(props: MarkdownProps) {
  return <LazyMarkdown {...props} onOpenLink={url => { void openAgentBrowserLocation(url); }} />;
}
