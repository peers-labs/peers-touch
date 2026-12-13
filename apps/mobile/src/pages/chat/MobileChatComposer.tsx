import { useEffect, useId, useReducer, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref, type RefObject } from 'react';
import {
  FieldFrame, Icon, IconButton, Text, TextArea,
  geometry, type TextAreaProps,
} from '@peers-touch/ui';

import { useMobileI18n } from '../../app/mobileI18n';
import { EmojiPalettePanel } from '../../components/emoji/EmojiPalettePanel';
import {
  initialVoicePressState,
  resolveVoicePointerReleaseRoute,
  voicePressReducer,
} from '../../features/chat/voicePressGesture';
import { VoiceRecordingOverlay } from './VoiceRecordingOverlay';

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
    readonly cancel: () => void;
    readonly finish: () => void;
  };
  readonly onChooseFile: () => void;
  readonly onTakePhoto: () => void;
  readonly onRecordVoice: (mode?: VoiceRecordStartMode) => void;
  readonly emojiOpen: boolean;
  readonly onEmojiOpenChange: (open: boolean) => void;
  readonly recentEmojis: readonly string[];
  readonly onEmojiUsed: (emoji: string) => void;
  readonly nativePickers?: ReactNode;
}

/** Render-only writing dock. Draft, media, submission and persistence stay with ChatPage. */
export function MobileChatComposer(props: MobileChatComposerProps) {
  const { t } = useMobileI18n();
  const voiceHelpId = useId();
  // The "+" capability grid is composer-local state; the emoji panel is owned
  // by ChatPage so focusing the text field can dismiss it. The two are mutually
  // exclusive and both sit above the writing bar.
  const [toolsOpen, setToolsOpen] = useState(false);
  const unavailable = props.toolsDisabled
    ? { kind: 'disabled' as const, reason: t('mobile.chat.composerToolsBusy') }
    : undefined;
  const canSend = !props.sendDisabledReason;

  // WeChat-style press-and-hold gesture. The reducer owns the phase and the
  // slide-up cancel zone; this component only bridges pointer events.
  const [pressState, transitionPress] = useReducer(voicePressReducer, initialVoicePressState);
  const activePointerIdRef = useRef<number | null>(null);
  // Marks a pointer sequence whose trailing compatibility click must be dropped.
  // It is consumed by the click handler so click-only environments still latch.
  const pointerHandledRef = useRef(false);
  const cancelVoiceRef = useRef<() => void>(() => undefined);
  cancelVoiceRef.current = () => props.recording?.cancel();
  const recordingActiveRef = useRef(false);
  recordingActiveRef.current = props.recording?.active === true;
  const holdOverlayVisible = pressState.phase !== 'idle' || props.recording?.active === true;
  const overlayCancelArmed = pressState.cancelArmed;

  const resetPress = () => {
    activePointerIdRef.current = null;
    transitionPress({ type: 'reset' });
  };

  const handleVoicePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (props.toolsDisabled || props.inputDisabled) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (activePointerIdRef.current !== null) return;
    event.preventDefault();
    activePointerIdRef.current = event.pointerId;
    pointerHandledRef.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a progressive enhancement; move/up still bubble.
    }
    transitionPress({ type: 'press', y: event.clientY });
    props.onRecordVoice('hold');
  };

  const handleVoicePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    transitionPress({ type: 'move', y: event.clientY });
  };

  const handleVoicePointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    const route = resolveVoicePointerReleaseRoute({
      cancelArmed: pressState.cancelArmed,
      recordingActive: recordingActiveRef.current,
    });
    resetPress();
    if (route === 'cancel') {
      props.recording?.cancel();
    } else if (route === 'finish') {
      props.recording?.finish();
    } else {
      // The async start (permission / getUserMedia) is still in flight. A stop
      // now would bump the capture generation and invalidate the start, so
      // promote this quick tap to latch mode: the start continues, the HUD
      // stays open via recording.active and finish/cancel remain available.
      props.onRecordVoice('latch');
    }
  };

  const handleVoicePointerCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    resetPress();
    props.recording?.cancel();
  };

  // Keyboard and assistive-technology activation produces a detail-0 click;
  // pointer/touch clicks carry detail>0 and follow a pointer sequence that
  // already resolved the gesture. The marker also lets click-only environments
  // (no pointer events at all) start latch mode through a plain click.
  const handleVoiceActivate = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const pointerGestureSeen = pointerHandledRef.current;
    pointerHandledRef.current = false;
    if (pointerGestureSeen && event.detail !== 0) return;
    props.onRecordVoice('latch');
  };

  useEffect(() => {
    if (pressState.phase === 'idle') return;
    const cancelOnBlur = () => {
      // A native permission prompt can blur the window before capture starts;
      // only cancel a recording that is actually active.
      if (!recordingActiveRef.current) return;
      resetPress();
      cancelVoiceRef.current();
    };
    window.addEventListener('blur', cancelOnBlur);
    return () => window.removeEventListener('blur', cancelOnBlur);
    // resetPress is a stable dispatcher wrapper; phase drives the subscription.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pressState.phase]);

  useEffect(() => {
    if (props.recording?.active && pressState.phase === 'pressing') {
      transitionPress({ type: 'recording-started' });
    }
  }, [props.recording?.active, pressState.phase]);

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
    { id: 'chat.attach.voice', iconId: 'mic', label: t('mobile.chat.composerVoice'), onActivate: () => props.onRecordVoice('latch') },
  ] as const;

  return (
    <footer className="message-composer">
      <div className="message-composer-input-panels" ref={props.inputPanelRef}>
        {props.emojiOpen && (
          <div className="message-composer-panel emoji-panel">
            <EmojiPalettePanel
              recent={props.recentEmojis}
              onSelect={insertEmoji}
            />
          </div>
        )}
        {toolsOpen && (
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
        {props.context && (
          <div className="message-editing-banner" data-composer-quote={props.editing ? 'edit' : 'reply'}>
            <Text tone="secondary" truncate>{props.context.text}</Text>
            <IconButton actionId="chat.composer.context.cancel" iconId="close" label={t('common.action.cancel')}
              emphasis="quiet" density="comfortable" onActivate={props.context.onCancel} />
          </div>
        )}
        <FieldFrame appearance="composer" className="message-composer-bar"
          disabled={props.inputDisabled} data-composer-mode={props.editing ? 'editing' : 'compose'}>
          <IconButton actionId="chat.composer.voice" iconId="audio-lines" iconSize={22}
            label={t('mobile.chat.composerVoice')} emphasis="quiet" density="comfortable"
            className="voice-hold-button"
            aria-describedby={voiceHelpId}
            availability={unavailable}
            onActivate={handleVoiceActivate}
            onPointerDown={handleVoicePointerDown}
            onPointerMove={handleVoicePointerMove}
            onPointerUp={handleVoicePointerUp}
            onPointerCancel={handleVoicePointerCancel} />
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
        </FieldFrame>
        {props.nativePickers}
      </div>
      <span id={voiceHelpId} className="visually-hidden">{t('mobile.chat.voiceHoldHint')}</span>
      {holdOverlayVisible && props.recording ? (
        <VoiceRecordingOverlay
          seconds={props.recording.seconds}
          cancelArmed={overlayCancelArmed}
          onCancel={props.recording.cancel}
          onFinish={props.recording.finish}
        />
      ) : null}
    </footer>
  );
}
