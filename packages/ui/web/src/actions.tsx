import { forwardRef, useEffect, useId, useState, type ButtonHTMLAttributes, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { activationAllowed, disabledReason } from '@peers-touch/ui-semantics';
import type { ActionExecution, Availability, Density, Emphasis, ActionTone, ActionBehavior } from '@peers-touch/ui-contracts';
import type { IconId } from '@peers-touch/ui-assets';
import { Icon } from './icon';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'disabled'> {
  actionId: string;
  label?: string;
  emphasis?: Emphasis;
  tone?: ActionTone;
  density?: Density;
  /** Identity makes the image itself the complete hit control with no second
   *  button frame; composer carries the writing-control role and dock geometry. */
  appearance?: 'control' | 'identity' | 'composer';
  behavior?: ActionBehavior;
  availability?: Availability;
  execution?: ActionExecution;
  executionLabel?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  fullWidth?: boolean;
  /** Align a list action's content on the shared plane; centered by default. */
  contentAlign?: 'start' | 'center';
  onActivate?: ButtonHTMLAttributes<HTMLButtonElement>['onClick'];
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  actionId, label, children, emphasis = 'secondary', tone = 'neutral', density = 'normal',
  appearance = 'control', behavior = 'action', availability, execution = 'idle', executionLabel,
  leading, trailing, fullWidth, contentAlign = 'center', onActivate, onClick, className = '', ...props
}, ref) {
  const reason = disabledReason(availability);
  const allowed = activationAllowed(availability, execution);
  // B19: an unavailable command stays focusable and exposes its reason to AT;
  // activation is intercepted here instead of relying on the native disabled
  // attribute (whose title is unreachable by keyboard/touch and never read).
  const reasonId = useId();
  const busy = execution === 'pending' || execution === 'recovering';
  return (
    <button {...props} ref={ref} type={behavior === 'action' ? 'button' : behavior}
      className={`pt-button ${className}`} data-action-id={actionId} data-emphasis={emphasis}
      data-content-align={contentAlign}
      data-tone={tone} data-density={density} data-execution={execution}
      data-appearance={appearance}
      data-full-width={fullWidth || undefined}
      aria-disabled={!allowed || undefined} aria-busy={busy || undefined}
      aria-label={props['aria-label'] ?? label}
      aria-describedby={reason ? `${reasonId} ${props['aria-describedby'] ?? ''}`.trim() : props['aria-describedby']}
      title={reason ?? props.title}
      onKeyDown={event => {
        if (!allowed && ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
          event.preventDefault();
          return;
        }
        props.onKeyDown?.(event);
      }}
      onClick={event => {
        if (!allowed) { event.preventDefault(); return; }
        (onActivate ?? onClick)?.(event);
      }}>
      <span className="pt-button-content">{leading}{label ?? children}{trailing}</span>
      {busy && (
        <span className="pt-button-pending" role="status" aria-label={executionLabel ?? 'Pending'}>
          <span className="pt-spinner" />
        </span>
      )}
      {reason && <span id={reasonId} className="pt-sr-only">{reason}</span>}
    </button>
  );
});
export interface IconButtonProps extends Omit<ButtonProps, 'label' | 'children' | 'leading' | 'trailing' | 'appearance'> {
  iconId: IconId;
  iconSize?: number;
  label: string;
  /** control/identity inherit the Button contract; composer adds writing-dock geometry. */
  appearance?: 'control' | 'identity' | 'composer';
}
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({
  iconId, iconSize, label, appearance, className = '', ...props
}, ref) {
  if (!label.trim()) throw new Error('IconButton requires a visible or accessible action label.');
  return <Button {...props} ref={ref} label={undefined} aria-label={label} title={props.title ?? label}
    appearance={appearance}
    className={`pt-icon-button ${className}`}><Icon iconId={iconId} size={iconSize} /></Button>;
});
export interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> { emphasis?: 'inline' | 'quiet'; truncate?: boolean }
export function Link({ emphasis = 'inline', truncate, style, className = '', ...props }: LinkProps) {
  return <a {...props} style={{ ...(truncate ? { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const : {}), ...style }}
    className={`pt-link ${className}`} data-emphasis={emphasis} />;
}
export interface ToggleProps extends Omit<ButtonProps, 'onActivate' | 'aria-pressed'> {
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
}
export function Toggle({ selected, onSelectedChange, ...props }: ToggleProps) {
  return <Button {...props} aria-pressed={selected} onActivate={() => onSelectedChange(!selected)} />;
}
export interface CopyButtonProps extends Omit<ButtonProps, 'onActivate'> {
  text: string;
  copiedLabel: string;
  /** Use the shared icon action geometry while keeping spoken feedback. */
  iconOnly?: boolean;
  copiedDurationMs?: number;
  clipboardPort?: { writeText: (text: string) => Promise<void> };
  onCopyError?: (error: unknown) => void;
}
async function writeClipboardText(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // HTTP previews lack the Clipboard API. Keep fallback and focus in the primitive.
  const focused = document.activeElement;
  const selection = document.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
  const input = document.createElement('textarea');
  input.value = text;
  input.setAttribute('readonly', '');
  input.setAttribute('aria-hidden', 'true');
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.append(input);
  try {
    input.select();
    if (!document.execCommand('copy')) throw new Error('Clipboard copy was denied.');
  } finally {
    input.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    if (selection) { selection.removeAllRanges(); for (const range of ranges) selection.addRange(range); }
  }
}
export function CopyButton({ text, copiedLabel, copiedDurationMs = 2500, label, onCopyError, clipboardPort,
  iconOnly, className = '', ...props }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  // B07: success is a transient confirmation, not a permanent relabel; the
  // timer is owned by the control and cleared on unmount/re-copy.
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), copiedDurationMs);
    return () => window.clearTimeout(timer);
  }, [copied, copiedDurationMs]);
  return <Button {...props} aria-live="polite" aria-label={iconOnly ? copied ? copiedLabel : props['aria-label'] ?? label : props['aria-label']}
    className={`${iconOnly ? 'pt-icon-button' : ''} ${className}`}
    leading={<Icon iconId={copied ? 'check' : 'copy'} />}
    onActivate={async () => {
      try { await (clipboardPort ? clipboardPort.writeText(text) : writeClipboardText(text)); setCopied(true); }
      catch (error) { setCopied(false); onCopyError?.(error); }
    }}>
    <span className={iconOnly ? 'pt-sr-only' : 'pt-copy-label'}>
      <span className={copied ? 'pt-copy-permanent pt-is-hidden-visually' : 'pt-copy-permanent'}>{label}</span>
      {copied && <span className="pt-copy-transient" role="status">{copiedLabel}</span>}
    </span>
  </Button>;
}
export interface DownloadButtonProps extends Omit<LinkProps, 'href' | 'download'> {
  source: string; filename: string; label: string;
  /** File actions share Button geometry; inline downloads remain text links. */
  appearance?: 'inline' | 'control';
  actionId?: string;
  density?: Density;
  availability?: Availability;
}
export function DownloadButton({ source, filename, label, appearance = 'inline', actionId, density = 'compact',
  availability, emphasis = 'inline', className = '', onClick, ...props }: DownloadButtonProps) {
  const reasonId = useId();
  const reason = disabledReason(availability);
  const allowed = activationAllowed(availability, 'idle');
  const attributes = {
    ...props, href: allowed ? source : undefined, download: filename,
    role: props.role ?? 'link',
    tabIndex: props.tabIndex ?? (!allowed ? 0 : undefined),
    'aria-label': props['aria-label'] ?? label,
    'aria-disabled': !allowed || undefined,
    'aria-describedby': reason ? `${reasonId} ${props['aria-describedby'] ?? ''}`.trim() : props['aria-describedby'],
    title: reason ?? props.title,
    onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (!allowed) { event.preventDefault(); return; }
      onClick?.(event);
    },
  };
  if (appearance === 'inline') return <Link {...attributes} className={className} emphasis={emphasis}>
    {label}{reason && <span id={reasonId} className="pt-sr-only">{reason}</span>}
  </Link>;
  return <a {...attributes} tabIndex={props.tabIndex ?? 0}
    className={`pt-button ${className}`} data-action-id={actionId} data-emphasis="quiet"
    data-density={density} data-tone="neutral" data-appearance="control" data-execution="idle">
    <span className="pt-button-content"><Icon iconId="download" />{label}</span>
    {reason && <span id={reasonId} className="pt-sr-only">{reason}</span>}
  </a>;
}
export interface ActionGroupProps { label: string; children: ReactNode; className?: string }
export function ActionGroup({ label, children, className = '' }: ActionGroupProps) {
  return <div className={`pt-action-group ${className}`} role="group" aria-label={label}>{children}</div>;
}
