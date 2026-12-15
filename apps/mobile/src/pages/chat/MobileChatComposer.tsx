import { useEffect, useReducer, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import {
  FieldFrame, Icon, IconButton, Text, TextArea,
  geometry, type TextAreaProps,
} from '@peers-touch/ui';

import { useMobileI18n } from '../../app/mobileI18n';
import { EmojiPalettePanel } from '../../components/emoji/EmojiPalettePanel';
import {
  composerInputModeReducer,
  initialComposerInputMode,
} from '../../features/chat/composerInputMode';
import type { VoiceLevelMeter } from '../../features/chat/voiceMeter';
import { ComposerRecordingSurface } from './ComposerRecordingSurface';

export type VoiceRecordStartMode = 'hold' | 'latch';

export interface MobileChatComposerProps {
  readonly draft: string;
  readonly placeholder: string;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly composerRef: Ref<HTMLDivElement>;
  readonly inputPanelRef: Ref<HTMLDivElement>;
  readonly inputProps?: TextAreaProps & { [key: `data-${string}`]: string | boolean | undefined };
  readonly onDraftChange: (value: string) => void;
  readonly onSend: () => void;
  readonly sendDisabledReason?: string;
  readonly sending: boolean;
  readonly toolsDisabled: boolean;
  readonly inputDisabled: boolean;
  readonly editing: boolean;
  readonly keyboardOpen: boolean;
  readonly title: string;
  readonly context?: { readonly text: string; readonly onCancel: () => void };
  readonly attachments?: ReactNode;
  readonly recording?: {
    readonly active?: boolean;
    readonly seconds: number;
    readonly meter?: VoiceLevelMeter;
    readonly cancel: () => void;
    readonly finish: () => void;
  };
  readonly onChooseFile: () => void;
  readonly onTakePhoto: () => void;
  readonly onRecordVoice: (mode?: VoiceRecordStartMode) => boolean | void | Promise<boolean | void>;
  readonly emojiOpen: boolean;
  readonly onEmojiOpenChange: (open: boolean) => void;
  readonly recentEmojis: readonly string[];
  readonly onEmojiUsed: (emoji: string) => void;
  readonly nativePickers?: ReactNode;
}

/** Render-only writing dock. Draft, media, submission and persistence stay with ChatPage. */
export function MobileChatComposer(props: MobileChatComposerProps) {
  const { t } = useMobileI18n();
  // The "+" capability grid is composer-local state; the emoji panel is owned
  // by ChatPage so focusing the text field can dismiss it. The two are mutually
  // exclusive and both sit above the writing bar.
  const [toolsOpen, setToolsOpen] = useState(false);
  // One presentation state machine for the shared bar frame: text vs inline
  // recording. The MediaRecorder lifecycle lives in the page hook.
  const [mode, transitionMode] = useReducer(composerInputModeReducer, initialComposerInputMode);
  const recorderActive = props.recording?.active === true;
  const isRecording = mode === 'recording' || recorderActive;
  const previousActiveRef = useRef(false);

  const unavailable = props.toolsDisabled
    ? { kind: 'disabled' as const, reason: t('mobile.chat.composerToolsBusy') }
    : undefined;
  const canSend = !props.sendDisabledReason;

  // A terminal recorder transition (sent / cancelled / too short / failed
  // after start) returns the dock to the text surface.
  useEffect(() => {
    if (previousActiveRef.current && !recorderActive) {
      transitionMode({ type: 'reset' });
    }
    previousActiveRef.current = recorderActive;
  }, [recorderActive]);

  const enterRecording = async () => {
    if (props.toolsDisabled || props.inputDisabled) return;
    setToolsOpen(false);
    props.onEmojiOpenChange(false);
    transitionMode({ type: 'start' });
    const started = await props.onRecordVoice('latch');
    // Permission denial / unsupported / busy: collapse back to text. The page
    // already raises the localized failure toast.
    if (started === false) transitionMode({ type: 'reset' });
  };

  const cancelRecording = () => {
    props.recording?.cancel();
    transitionMode({ type: 'cancel' });
  };

  const sendRecording = () => {
    props.recording?.finish();
    transitionMode({ type: 'send' });
  };

  const insertEmoji = (emoji: string) => {
    const input = props.inputRef.current;
    const start = input?.selectionStart ?? props.draft.length;
    const end = input?.selectionEnd ?? start;
    props.onDraftChange(`${props.draft.slice(0, start)}${emoji}${props.draft.slice(end)}`);
    props.onEmojiUsed(emoji);
    props.onEmojiOpenChange(false);
    requestAnimationFrame(() => {
      input?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const toggleEmoji = () => {
    props.inputRef.current?.blur();
    setToolsOpen(false);
    props.onEmojiOpenChange(!props.emojiOpen);
  };

  const toggleTools = () => {
    props.inputRef.current?.blur();
    props.onEmojiOpenChange(false);
    setToolsOpen((value) => !value);
  };

  const capabilityActions = [
    { id: 'chat.attach.album', iconId: 'image', label: t('mobile.chat.composerAlbum'), onActivate: props.onChooseFile },
    { id: 'chat.attach.camera', iconId: 'camera', label: t('mobile.chat.takePhoto'), onActivate: props.onTakePhoto },
    { id: 'chat.attach.voice', iconId: 'mic', label: t('mobile.chat.composerVoice'), onActivate: () => void enterRecording() },
  ] as const;

  return (
    <footer className="message-composer" data-composer-mode={isRecording ? 'recording' : 'text'}>
      <div className="message-composer-input-panels" ref={props.inputPanelRef}>
        {props.emojiOpen && !isRecording && (
          <div className="message-composer-panel emoji-panel">
            <EmojiPalettePanel
              recent={props.recentEmojis}
              onSelect={insertEmoji}
            />
          </div>
        )}
        {toolsOpen && !isRecording && (
          <div className="message-composer-panel composer-tools-panel" data-product-surface="chat.composer-tools">
            {capabilityActions.map((action) => (
              <button
                key={action.id}
                type="button"
                className="composer-tool-cell"
                data-action-id={action.id}
                disabled={props.toolsDisabled}
                onClick={() => {
                  setToolsOpen(false);
                  action.onActivate();
                }}
              >
                <span className="composer-tool-icon"><Icon iconId={action.iconId} size={26} /></span>
                <span className="composer-tool-label">{action.label}</span>
              </button>
            ))}
          </div>
        )}
        {props.attachments}
      </div>
      <div className="message-composer-surface" ref={props.composerRef}>
        <span className="chat-keyboard-context" role="heading" aria-level={1}>{props.title}</span>
        {props.context && !isRecording && (
          <div className="message-editing-banner" data-composer-quote={props.editing ? 'edit' : 'reply'}>
            <Text tone="secondary" truncate>{props.context.text}</Text>
            <IconButton actionId="chat.composer.context.cancel" iconId="close" label={t('common.action.cancel')}
              emphasis="quiet" density="comfortable" onActivate={props.context.onCancel} />
          </div>
        )}
        <FieldFrame appearance="composer" className="message-composer-bar"
          disabled={props.inputDisabled} data-composer-mode={props.editing ? 'editing' : 'compose'}>
          {isRecording ? (
            <>
              <IconButton actionId="chat.voice.cancel" iconId="delete" iconSize={22}
                label={t('common.action.cancel')} tone="danger" emphasis="quiet" density="comfortable"
                onActivate={cancelRecording} />
              <span className="message-composer-input-frame">
                <ComposerRecordingSurface
                  seconds={props.recording?.seconds ?? 0}
                  meter={props.recording?.meter}
                />
              </span>
              <IconButton actionId="chat.voice.finish" iconId="send" iconSize={18}
                aria-label={t('common.action.send')} label={t('common.action.send')}
                density="comfortable" emphasis="primary" onActivate={sendRecording} />
            </>
          ) : (
            <>
              <IconButton actionId="chat.composer.voice" iconId="audio-lines" iconSize={22}
                label={t('mobile.chat.composerVoice')} emphasis="quiet" density="comfortable"
                className="voice-toggle-button"
                availability={unavailable}
                onActivate={() => void enterRecording()} />
              <span className="message-composer-input-frame">
                <TextArea {...props.inputProps} ref={props.inputRef} className="message-composer-input"
                  framing="embedded" density="comfortable" autoGrow rows={1}
                  minimumRows={geometry.composer.collapsedRows}
                  maximumRows={geometry.composer.expandedRows}
                  value={props.draft} onValueChange={props.onDraftChange} placeholder={props.placeholder}
                  aria-label={props.placeholder} disabled={props.inputDisabled}
                  data-product-surface={props.keyboardOpen ? 'chat.composer-keyboard' : undefined}
                  autoComplete="off" autoCorrect="off" autoCapitalize="sentences" />
              </span>
              <IconButton actionId="chat.composer.emoji" iconId="smile" iconSize={22}
                label={t('mobile.chat.composerEmoji')} emphasis="quiet" density="comfortable"
                aria-pressed={props.emojiOpen} availability={unavailable}
                onActivate={toggleEmoji} />
              {canSend ? (
                <IconButton actionId="chat.send-message" iconId="send" iconSize={18}
                  aria-label={t('common.action.send')} label={t('common.action.send')}
                  density="comfortable" emphasis="primary"
                  execution={props.sending ? 'pending' : 'idle'} onActivate={props.onSend} />
              ) : (
                <IconButton actionId="chat.composer.tools" iconId="plus" iconSize={22}
                  label={t('mobile.chat.composerMore')} emphasis="quiet" density="comfortable"
                  aria-pressed={toolsOpen} availability={unavailable}
                  onActivate={toggleTools} />
              )}
            </>
          )}
        </FieldFrame>
        {props.nativePickers}
      </div>
    </footer>
  );
}
