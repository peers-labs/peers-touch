/**
 * Lynx Switch — the shared Peers toggle.
 *
 * Token-driven track/knob rendering so applets do not hand-roll switches with
 * inconsistent radii and colors. Tap is bound through the native `bindtap`
 * event; the public callback stays the React `onChange` contract.
 */
import { color } from './tokens.ts';

export interface LynxSwitchProps {
  checked: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
  id?: string;
}

export function Switch({ checked, disabled = false, onChange, id }: LynxSwitchProps) {
  return (
    <view
      id={id}
      bindtap={() => {
        if (!disabled) onChange?.(!checked);
      }}
      style={{
        width: '38px',
        height: '22px',
        borderRadius: '999px',
        backgroundColor: checked ? color.accent : color.borderStrong,
        padding: '2px',
        flexShrink: 0,
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <view
        style={{
          width: '18px',
          height: '18px',
          borderRadius: '999px',
          backgroundColor: color.white,
          marginLeft: checked ? '16px' : '0px',
        }}
      />
    </view>
  );
}
