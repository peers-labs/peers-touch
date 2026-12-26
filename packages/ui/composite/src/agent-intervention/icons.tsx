import type { CSSProperties } from 'react';
import { Icon } from '@peers-touch/ui';

/**
 * Internal mapping from the prototype's semantic icon names to registered
 * Peers glyph ids. The composite package does not depend on lucide-react; all
 * icons render through the canonical @peers-touch/ui Icon registry.
 */
type GlyphProps = { size?: number; className?: string; style?: CSSProperties };

function glyph(iconId: Parameters<typeof Icon>[0]['iconId']) {
  return function Glyph({ size = 16, className, style }: GlyphProps) {
    return <Icon iconId={iconId} size={size} className={className} style={style} />;
  };
}

export const AlertTriangle = glyph('warning');
export const Ban = glyph('ban');
export const CheckCheck = glyph('check-check');
export const ClipboardList = glyph('list-checks');
export const FilePenLine = glyph('edit');
export const FilePlus2 = glyph('file');
export const FileText = glyph('file-text');
export const Hand = glyph('shield');
export const OctagonX = glyph('ban');
export const ShieldCheck = glyph('shield-check');
export const Square = glyph('square');
export const Terminal = glyph('terminal');
export const Timer = glyph('timer');
export const Zap = glyph('zap');
