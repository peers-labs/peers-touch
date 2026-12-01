# Device tools

`mod.rs` owns builtin tool dispatch and authorized workspace resolution.
`workspace_file.rs` implements reads and atomic writes through the granted directory.
`result_failure.rs` maps actual failures to the original typed tool receipt.

`shell_process.rs` owns each command, output drainers and its execution control.
Unix commands use an isolated process group. Windows `windows_process_job.rs`
starts the command suspended, assigns it to a non-inherited kernel Job, and resumes
only the initial thread of that owned child. Assignment or resume failure terminates
the child before returning. The Job kills all members on close, including descendants
whose parent has already exited; no `taskkill` ancestry lookup is used.

The same owner serves MCP stdio. Normal exit, deadline and stop terminate the owned
tree before output threads are joined. Full bytes go to the original resource registry;
preview limits never discard the retained original.

File mutation dispatches use the same bound execution control and resource registry.
The file owner retains the actual predecessor before replacement and the exact written
bytes after replacement under the original dispatch's Before/After roles. Receipt
materialization accepts these immutable references only; it never rereads a workspace
path to manufacture a snapshot.
