import type { DocumentReaderProps } from '@peers-touch/ui-composite/document-reader';
import type { OutputView } from './types';

// Fixture material stays outside the JSON-persisted conversation projection.
const resource = { path: 'theme.css', name: 'theme.css', mimeType: 'text/css', size: 59n,
  sha256: '97b9c787ca53e914a65ff2b49c4d0eaa9f8b45a555f7f8c7c097590e8d63a09e', stationObjectRef: 'prototype:theme-v1' };
const original: Pick<DocumentReaderProps, 'bundle' | 'resources'> = {
  bundle: { entryPath: 'index.html', sha256: '4d5f511e47e69c16d2f3665b4b5b1fc3427f2eedb142db713a9daae35abdc813',
    resources: [resource] },
  resources: [{ resource, body: new TextEncoder().encode('body{font:16px/1.8 system-ui;padding:24px}h1{color:#32634a}') }],
};

export function outputOriginals(output: OutputView): Pick<DocumentReaderProps, 'bundle' | 'resources'> {
  return output.originalBundleId === 'html-v1' ? original : {};
}
