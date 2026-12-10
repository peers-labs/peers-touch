# Original tool call surface

`ToolCallSurface` owns the shared title, disclosure, progress, technical details,
approval context, decision controls and failure feedback. Frontend Eles and
Desktop consume its public `agent-tool-call` entry.

Hosts supply immutable tool facts, translated labels and original action
callbacks. Existing tool, result and artifact readers use its content slots.
The surface performs no request, execution, approval, history or storage work.
Desktop's original ToolRuntime and Station ToolDispatch retain those duties.

The original prototype ledger owns source admission. Production entry is
`ToolCallItem → ToolCallPresentation`; prototype entry is
`MessageBubble → ToolCallView`. `ToolCallBody` retains prototype reader examples.
