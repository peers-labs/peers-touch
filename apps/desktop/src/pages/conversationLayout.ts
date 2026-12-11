// Single horizontal geometry owner for the Agent conversation surface.
//
// Both tracks use the available conversation width with small, symmetric insets.
// The reading container separately reserves the actual right-side tool rail.
// Every band of ChatPage (scroll body, composer bar) MUST derive its insets
// from these constants instead of redeclaring local widths.
// Source of truth: packages/prototypes/shared/ui-system/agent
// (North Star DesignDirections conversation geometry) and composer.md §5.1.

export const CONVERSATION_CONTENT_WIDTH = 'calc(100% - 16px)';
export const CONVERSATION_CONTENT_WIDTH_NARROW = 'calc(100% - 16px)';
export const CONVERSATION_DOCK_WIDTH = 'calc(100% - 12px)';
// 38px floating card + 16px frame inset + 10px clearance from reading content.
export const CONVERSATION_TOOL_LANE_WIDTH = 64;

export function conversationContentWidth(narrow: boolean | undefined): string {
  return narrow ? CONVERSATION_CONTENT_WIDTH_NARROW : CONVERSATION_CONTENT_WIDTH;
}
