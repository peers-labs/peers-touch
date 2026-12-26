import { X } from 'lucide-react';
import { removeRailPin, useRailPins } from '../../store/railPins';
import './RailPins.css';

interface RailPinsProps {
  readonly onOpen: (id: string) => void;
}

/**
 * Primary-rail extension zone for pinned applets (promoted from the prototype
 * `RailPins`). Pinned tiles sit between the primary nav and the bottom
 * plugin/settings group; clicking reopens the applet, the hover X unpins.
 */
export function RailPins({ onOpen }: RailPinsProps) {
  const pins = useRailPins();
  if (pins.length === 0) return null;

  return (
    <div className="ds-rail-pins" data-rail-pins="true" aria-label="已固定的插件">
      {pins.map((pin) => (
        <span className="ds-rail-pin-entry" key={pin.id} data-rail-pin-id={pin.id}>
          <button
            type="button"
            className="ds-rail-pin"
            aria-label={`打开 ${pin.name}`}
            title={pin.name}
            onClick={() => onOpen(pin.id)}
          >
            <span
              className="ds-rail-pin-tile"
              style={{
                background: `linear-gradient(135deg, hsl(${pin.hue} 38% 42%), hsl(${pin.hue} 32% 30%))`,
              }}
            >
              {pin.label}
            </span>
          </button>
          <button
            type="button"
            className="ds-rail-pin-unpin"
            aria-label={`取消固定 ${pin.name}`}
            title="取消固定"
            onClick={(event) => {
              event.stopPropagation();
              removeRailPin(pin.id);
            }}
          >
            <X size={9} strokeWidth={2.6} />
          </button>
        </span>
      ))}
    </div>
  );
}
