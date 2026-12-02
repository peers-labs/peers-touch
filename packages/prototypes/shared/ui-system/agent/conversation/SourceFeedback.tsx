import { useState } from 'react';
import {
  ActionGroup, Alert, Button, CodeBlock, Field, Flex, NumberField, Segmented, TextArea,
} from '@peers-touch/ui';
import enChat from '../../../../../locales/en/chat.json';
import zhChat from '../../../../../locales/zh-CN/chat.json';
import { usePrefs } from '../../prefs';
import { draftId } from './composer-state';
import type { SourceFeedbackAction } from './types';

/** Original source coordinates are staged through the existing Topic draft owner. */
export function SourceFeedback({ path, before, after, sourceId, beforeDigest, afterDigest,
  sourceKind = 'artifact', onStage }: {
  path: string;
  before: string;
  after: string;
  sourceId: string;
  beforeDigest?: string;
  afterDigest?: string;
  sourceKind?: 'artifact' | 'workspace';
  onStage: SourceFeedbackAction;
}) {
  const prefs = usePrefs();
  const copy = prefs.locale === 'zh-CN' ? zhChat : enChat;
  const [side, setSide] = useState('after');
  const [startLine, setStartLine] = useState(1);
  const [endLine, setEndLine] = useState(1);
  const [comment, setComment] = useState('');
  const [staged, setStaged] = useState(false);
  const body = side === 'before' ? before : after;
  const lines = body.split('\n');
  const beforeLabel = copy[sourceKind === 'workspace' ? 'chat.input.sourceBase' : 'chat.input.sourceBefore'];
  const afterLabel = copy[sourceKind === 'workspace' ? 'chat.input.sourceWorktree' : 'chat.input.sourceAfter'];
  const valid = Number.isSafeInteger(startLine) && startLine > 0
    && Number.isSafeInteger(endLine) && endLine >= startLine && endLine <= lines.length;
  const selectedLines = (root: HTMLElement) => {
    const selected = window.getSelection();
    if (!selected || selected.isCollapsed || !selected.rangeCount) return;
    const range = selected.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
    const rows = Array.from(root.querySelectorAll('.pt-code-line'));
    const indexes = rows.flatMap((row, index) => range.intersectsNode(row) ? [index + 1] : []);
    if (!indexes.length) return;
    setStartLine(indexes[0]); setEndLine(indexes[indexes.length - 1]); setStaged(false);
  };
  const stage = () => {
    if (!valid) return;
    const selected = lines.slice(startLine - 1, endLine).join('\n')
      + (endLine < lines.length ? '\n' : '');
    const sideLabel = side === 'before' ? beforeLabel : afterLabel;
    onStage({
      id: `source:${draftId()}`,
      name: `${path.split('/').pop()} · ${sideLabel} ${startLine}–${endLine}`,
      kind: 'file', source: sourceKind, path,
      sizeLabel: `${new TextEncoder().encode(selected).length} B`,
      sourceSelection: {
        sourceId, side: sourceKind === 'workspace'
          ? side === 'before' ? 'base' : 'worktree'
          : side === 'before' ? 'before' : 'after', startLine, endLine,
        body: selected, digest: side === 'before' ? beforeDigest : afterDigest,
      },
    }, comment);
    setComment(''); setStaged(true);
  };
  return <Flex direction="column" gap={8} data-pt-source-feedback={sourceId}>
    <ActionGroup label={copy['chat.input.sourceActions']}>
      <Segmented label={copy['chat.input.sourceSide']} value={side}
        options={[
          { value: 'before', label: beforeLabel },
          { value: 'after', label: afterLabel },
        ]} onValueChange={value => { setSide(value); setStaged(false); }} />
      <Field label={copy['chat.input.sourceStartLine']}>
        <NumberField min={1} value={startLine} onValueChange={value => {
          setStartLine(value ?? 0); setStaged(false);
        }} />
      </Field>
      <Field label={copy['chat.input.sourceEndLine']}>
        <NumberField min={1} value={endLine} onValueChange={value => {
          setEndLine(value ?? 0); setStaged(false);
        }} />
      </Field>
      <Button actionId={`source.snapshot.feedback.${sourceId}`}
        label={copy['chat.input.attachSelectedLines']} onActivate={stage}
        availability={!valid ? { kind: 'disabled', reason: copy['chat.input.invalidLineRange'] } : undefined} />
    </ActionGroup>
    <Field label={copy['chat.input.sourceComment']}>
      <TextArea value={comment} onValueChange={value => { setComment(value); setStaged(false); }} />
    </Field>
    {staged && <Alert variant="inline" tone="success" title={copy['chat.input.sourceStaged']} />}
    <CodeBlock code={body} language="text" lineNumbers
      label={side === 'before' ? beforeLabel : afterLabel}
      onMouseUp={event => selectedLines(event.currentTarget)}
      onKeyUp={event => selectedLines(event.currentTarget)} />
  </Flex>;
}
