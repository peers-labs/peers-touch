import { Button } from '@peers-touch/ui';
import { Download, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChatMessage } from '../../store/chat';
import type { TurnReadingRecord } from '../../store/streaming/orderedTurnReading';
import { LazyMarkdown as Markdown } from '../LazyMarkdown';
import { ToolCallsBlock } from './ToolCallCard';

export function TurnOrderedReading({
  record, message, onRequestAgain, onExportCode, onRunCode, motionActive = false,
}: {
  record: TurnReadingRecord | undefined;
  message: ChatMessage;
  onRequestAgain: () => Promise<void>;
  onExportCode: (code: string, language: string) => void;
  onRunCode: (code: string, language: string) => void;
  motionActive?: boolean;
}) {
  const { t } = useTranslation('chat');
  const phase = record?.phase ?? 'loading';
  return (
    <div
      data-pt-agent-ordered-reading={message.turnId}
      data-pt-agent-ordered-reading-state={phase}
      data-pt-agent-ordered-reading-attempt={record?.attemptId}
    >
      <ol className="sc-turn-reading__rows" aria-label={t('chat.orderedReading.label')}>
        {(record?.rows ?? []).map((row) => (
          <li
            key={row.sequence}
            data-pt-agent-ordered-reading-kind={row.kind}
            data-pt-agent-ordered-reading-sequence={row.sequence}
            data-pt-agent-ordered-reading-last-sequence={row.lastSequence}
            data-pt-agent-ordered-reading-call={row.kind === 'text' ? undefined : row.callId}
          >
            {row.kind === 'text' ? (
              <div className="selectable">
                <Markdown
                  content={row.text}
                  streaming={!!message.loading}
                  style={{ fontSize: 14 }}
                  codeActions={(block) => (
                    <span className="sc-code-actions">
                      <Button
                        actionId="code-block-export" emphasis="quiet" density="compact"
                        leading={<Download size={14} />} label={t('chat.message.code.export')}
                        onActivate={() => onExportCode(block.code, block.language)}
                      />
                      <Button
                        actionId="code-block-run" emphasis="quiet" density="compact"
                        leading={<Play size={14} />} label={t('chat.message.code.run')}
                        onActivate={() => onRunCode(block.code, block.language)}
                      />
                    </span>
                  )}
                />
              </div>
            ) : row.kind === 'tool_call' ? (
              <ToolCallsBlock
                toolCalls={(message.toolCalls ?? []).filter((tool) => tool.id === row.callId)}
                messageId={message.id}
                turnId={message.turnId}
                onRequestAgain={onRequestAgain}
                motionActive={motionActive}
              />
            ) : (
              <small>{t('chat.orderedReading.tool_result', { tool: row.toolName })}</small>
            )}
          </li>
        ))}
      </ol>
      {phase !== 'ready' && (
        <p role="status">{t(`chat.orderedReading.${phase}`)}</p>
      )}
    </div>
  );
}
