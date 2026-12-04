import { Text } from '@peers-touch/ui';

export function BrowserPreview({ url }: { url: string }) {
  return <Text tone="muted">原型页面 · {url}</Text>;
}
