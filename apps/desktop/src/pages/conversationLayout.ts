// Single horizontal geometry owner for the Agent conversation surface.
//
// The reading column is a flex row: the left RequestIndex dot lane, the
// ScrollArea (centered readable column), and the floating WorkbenchRail.
// Both tracks use the available conversation width with small, symmetric
// insets; the reading container separately reserves the right tool rail.
// The composer dock shares the same root-relative insets so its edges line
// up with the reading column. Every band of ChatPage (scroll body, composer
// bar) MUST derive its insets from these constants instead of redeclaring
// local widths.
// Source of truth: packages/prototypes/shared/ui-system/agent
// (North Star DesignDirections conversation geometry) and composer.md §5.1.

import { geometry } from '@peers-touch/ui';

// Symmetric breathing inset between the scroll host edge and the column.
export const CONVERSATION_READING_INSET = 8;
export const CONVERSATION_CONTENT_WIDTH = `calc(100% - ${CONVERSATION_READING_INSET * 2}px)`;
export const CONVERSATION_CONTENT_WIDTH_NARROW = `calc(100% - ${CONVERSATION_READING_INSET * 2}px)`;
// 38px floating card + 16px frame inset + 10px clearance from reading content.
export const CONVERSATION_TOOL_LANE_WIDTH = 64;
// Left RequestIndex lane: the 22px dot track is centered in a 28px column.
export const CONVERSATION_INDEX_LANE_WIDTH = 28;
// Composer dock frame inset. The composer/queue dock stays symmetric on both
// sides per the North Star frame contract ("输入框距父级边缘统一 8px"); the
// floating tool rail and RequestIndex lane belong to the reading band and must
// not shrink the centered dock.
export function conversationDockInsets(): ConversationHorizontalInsets {
  const inset = geometry.composer.outerInset;
  return { left: inset, right: inset };
}

// ---- Right tool-rail axis (single geometry source) -----------------------
// The floating rail is `.pt-conversation-tools`: right offset = --pt-space-md
// (16), padding = --pt-space-xxs (4), and every tile is the compact IconButton
// size --pt-control-compact (28) with a 1px card border. The card is therefore
// 28 + 2*4 + 2*1 = 38 wide; its icon center sits 16 + 38/2 = 35px from the
// root's right edge. The right-aligned You avatar must share this axis.
export const CONVERSATION_TOOL_RAIL_RIGHT_INSET = geometry.space.md;
export const CONVERSATION_TOOL_RAIL_PADDING = geometry.space.xxs;
export const CONVERSATION_TOOL_TILE_SIZE = geometry.control.compact;
export const CONVERSATION_TOOL_RAIL_BORDER = 1;
export const CONVERSATION_TOOL_RAIL_WIDTH =
  CONVERSATION_TOOL_TILE_SIZE
  + CONVERSATION_TOOL_RAIL_PADDING * 2
  + CONVERSATION_TOOL_RAIL_BORDER * 2;
/** Root-relative distance from the right edge to the rail icon/avatar axis. */
export const CONVERSATION_TOOL_RAIL_CENTER_INSET =
  CONVERSATION_TOOL_RAIL_RIGHT_INSET + CONVERSATION_TOOL_RAIL_WIDTH / 2;
// UserMessage renders UserSquareAvatar at size 32.
export const CONVERSATION_USER_AVATAR_SIZE = 32;
/**
 * Right padding of the transcript flex row that puts the right-aligned avatar
 * center on the rail axis. The centered content wrapper already leaves
 * CONVERSATION_READING_INSET (8) on each side, so:
 *   rowPadding + readingInset + avatarSize/2 = RAIL_CENTER_INSET
 * = 35 - 8 - 16 = 11px. Assistant bubbles keep the wider reading width and
 * may pass beneath the floating glass rail; only the user row axis is pinned.
 */
export const CONVERSATION_USER_AXIS_ROW_PADDING =
  CONVERSATION_TOOL_RAIL_CENTER_INSET
  - CONVERSATION_READING_INSET
  - CONVERSATION_USER_AVATAR_SIZE / 2;

export function conversationContentWidth(narrow: boolean | undefined): string {
  return narrow ? CONVERSATION_CONTENT_WIDTH_NARROW : CONVERSATION_CONTENT_WIDTH;
}

export interface ConversationHorizontalInsets {
  /** Root-relative left inset of the readable column / composer dock. */
  left: number;
  /** Root-relative right inset of the readable column / composer dock. */
  right: number;
}

/**
 * Root-relative horizontal insets shared by the scroll body and composer.
 * The left inset includes the dot lane only while that lane is actually
 * rendered (it is omitted for an empty conversation); the right inset includes
 * the floating tool rail reserve only while that rail is mounted (the
 * workbench panel replaces it and the row drops its right padding).
 */
export function conversationHorizontalInsets(
  toolRailVisible: boolean,
  indexLaneVisible = true,
): ConversationHorizontalInsets {
  return {
    left: (indexLaneVisible ? CONVERSATION_INDEX_LANE_WIDTH : 0) + CONVERSATION_READING_INSET,
    right: (toolRailVisible ? CONVERSATION_TOOL_LANE_WIDTH : 0) + CONVERSATION_READING_INSET,
  };
}

/**
 * Right padding for the transcript row itself. Unlike the composer reserve
 * (which keeps its 64px lane), the scroll surface extends beneath the floating
 * rail so no permanent dead strip remains; only the user avatar axis is
 * aligned to the rail center.
 */
export function conversationScrollRowRightPadding(toolRailVisible: boolean): number {
  return toolRailVisible ? CONVERSATION_USER_AXIS_ROW_PADDING : 0;
}
