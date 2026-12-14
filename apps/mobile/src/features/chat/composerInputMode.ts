/**
 * Single presentation state machine for the writing dock.
 *
 * The same bar reuses one frame for two modes:
 * - `text`: text field + emoji/plus cluster.
 * - `recording`: inline waveform + duration, with the left action becoming
 *   cancel and the right action becoming send.
 *
 * The MediaRecorder lifecycle stays in `useMobileChatVoiceRecorder`; this
 * reducer only owns which surface the dock presents and the explicit user
 * intents. Terminal recorder transitions (sent / cancelled / too short /
 * failed) dispatch `finish` to return to text.
 */
export type ComposerInputMode = 'text' | 'recording';

export type ComposerModeEvent =
  | { readonly type: 'start' }
  | { readonly type: 'cancel' }
  | { readonly type: 'send' }
  | { readonly type: 'reset' };

export const initialComposerInputMode: ComposerInputMode = 'text';

export function composerInputModeReducer(
  mode: ComposerInputMode,
  event: ComposerModeEvent,
): ComposerInputMode {
  switch (event.type) {
    case 'start':
      return 'recording';
    case 'cancel':
    case 'send':
    case 'reset':
      return 'text';
    default:
      return mode;
  }
}
