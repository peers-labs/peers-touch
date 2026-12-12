/**
 * OutputDock — Trae-style artifact preview in the right Workbench board.
 *
 * Opening an artifact from an OutputCollection row (image / audio / video /
 * document / diagram / code) lands here instead of a modal Dialog. The header
 * carries the file identity plus the two Trae-parity actions: open externally
 * and download. Rendering and export reuse the shared output-preview module.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Button, Empty, FileTypeGlyph, Flex, IconButton, ScrollArea, Spin, Text,
} from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../../prefs';
import type { OutputView } from '../../conversation/types';
import { OutputBody, downloadOutput, openOutputExternally } from '../../conversation/output-preview';

export function OutputDock({ output }: { output: OutputView | null }) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [resolved, setResolved] = useState<Record<string, OutputView>>({});
  const [pending, setPending] = useState<string>();
  const [downloadError, setDownloadError] = useState<string>();

  const item = output ? (resolved[output.id] ?? output) : null;

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => {
      if (output?.id === pending && output.recoveryBody !== undefined) {
        setResolved(previous => ({ ...previous, [output.id]: {
          ...output, body: output.recoveryBody,
          resource: { ...output.resource, state: 'available', failureReason: undefined },
        } }));
      }
      setPending(undefined);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [pending, output]);

  if (!item) {
    return (
      <div className="pa-wb-dock pa-wb-output" data-pt-wb-output>
        <div className="pa-wb-output__empty">
          <Empty description={t('agent.output.empty')} />
        </div>
      </div>
    );
  }

  const available = item.resource.state === 'available';

  return (
    <div className="pa-wb-dock pa-wb-output" data-pt-wb-output data-output-id={item.id}>
      <Flex direction="row" align="center" gap={8} className="pa-wb-output__head">
        <span className="pa-wb-output__glyph">
          <FileTypeGlyph filename={item.name} mimeType={item.mime} size={18} />
        </span>
        <Text tone="muted" truncate title={`${item.path} · ${item.mime} · ${item.sizeLabel}`}
          className="pa-wb-output__meta" style={{ flex: 1, minWidth: 0 }}>
          {item.path} · {item.sizeLabel}
        </Text>
        <IconButton
          actionId={`output.external.${item.id}`}
          iconId="arrow-up-right"
          iconSize={16}
          label={t('agent.output.external')}
          emphasis="quiet"
          density="compact"
          data-pt-output-external
          availability={!available
            ? { kind: 'disabled', reason: item.resource.failureReason ?? t('agent.output.loading') } : undefined}
          onActivate={() => { void openOutputExternally(item).catch(() => undefined); }}
        />
        <IconButton
          actionId={`output.download-dock.${item.id}`}
          iconId="download"
          iconSize={16}
          label={t('agent.output.download')}
          emphasis="quiet"
          density="compact"
          data-pt-output-download
          availability={!available
            ? { kind: 'disabled', reason: item.resource.failureReason ?? t('agent.output.loading') } : undefined}
          onActivate={() => {
            setDownloadError(undefined);
            void downloadOutput(item).catch(cause => setDownloadError(String(cause)));
          }}
        />
      </Flex>

      <ScrollArea className="pa-wb-output__body" data-pt-output-preview={item.presentation}>
        <Flex direction="column" gap={12} className="pa-wb-output__content">
          {downloadError && <Alert tone="warning" title={t('agent.output.downloadFailed')} description={downloadError} />}
          {pending === item.id ? <Spin label={t('agent.output.loading')} />
            : !available ? <>
              {item.resource.state === 'loading' && <Spin label={t('agent.output.loading')} />}
              <Alert tone="warning" title={item.resource.failureReason ?? t('agent.output.loading')}
                description="回答与已完成的结果仍然保留。" />
              {item.recoveryBody !== undefined && (
                <Button actionId={`output.recover-dock.${item.id}`} label={t('agent.output.retry')}
                  onActivate={() => setPending(item.id)} />
              )}
            </> : <OutputBody output={item} />}
        </Flex>
      </ScrollArea>
    </div>
  );
}
