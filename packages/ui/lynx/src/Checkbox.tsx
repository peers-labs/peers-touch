/**
 * Lynx Checkbox — the shared Peers selection control.
 *
 * Token-driven square box used for multi-select lists (access grants, filters).
 * Tap is bound through native `bindtap`; the public callback stays the React
 * `onChange` contract. Visual state is fully driven by `checked`.
 */
import { color, radius } from './tokens.ts';

export interface LynxCheckboxProps {
  checked: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
  id?: string;
}

/**
 * Render a token-driven Lynx checkbox.
 *
 * @param props checked state and change callback.
 * @returns a Lynx view containing the check glyph.
 */
export function Checkbox({ checked, disabled = false, onChange, id }: LynxCheckboxProps) {
  return (
    <view
      id={id}
      bindtap={disabled ? undefined : () => onChange?.(!checked)}
      style={{
        width: '16px',
        height: '16px',
        borderRadius: radius.xs,
        borderWidth: '1.5px',
        borderStyle: 'solid',
        borderColor: checked ? color.primary : color.borderStrong,
        backgroundColor: checked ? color.primary : color.surface,
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {checked ? (
        <text
          style={{
            color: color.white,
            fontSize: '10px',
            lineHeight: '12px',
            fontWeight: '700',
          }}
        >
          ✓
        </text>
      ) : null}
    </view>
  );
}
