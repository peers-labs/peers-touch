# Device tools

`mod.rs` owns builtin dispatch. `definition.rs` reads the shared builtin catalog.
`workspace_path.rs` resolves approved roots and terminal working directories.
`filesystem.rs` implements bounded UTF-8 line pages, listing and exact mutations.
`file_search.rs` uses globset, regex and WalkDir with bounded traversal and output.
`file_patch.rs` validates all original digests and non-overlapping edits before
writing. It retains original snapshots and reports each applied, failed or
unapplied member; the filesystem offers per-file replacement, not a transaction.
`shell_command.rs` applies machine-local argv policy; `clipboard.rs` owns native
clipboard access. The dispatcher grants no authority of its own.
`workspace_file.rs` implements reads and atomic writes through the granted directory.
`result_failure.rs` maps actual failures to the original typed tool receipt.

`shell_process.rs` owns each command, output drainers and its execution control.
Unix commands use an isolated process group. Windows `windows_process_job.rs`
starts the command suspended, assigns it to a non-inherited kernel Job, and resumes
only the initial thread of that owned child. Assignment or resume failure terminates
the child before returning. The Job kills all members on close, including descendants
whose parent has already exited; no `taskkill` ancestry lookup is used.

The same owner serves MCP stdio. Normal exit, deadline and stop terminate the owned
group or Job before output threads are joined. Unix pipe workers use nonblocking
I/O and close within a fixed 250ms cleanup tail. A descendant that leaves the Unix
group is outside that containment boundary; it cannot keep local pipe workers
blocked. Missing EOF or unconfirmed leader cleanup produces failure with retained
partial bytes. Full bytes go to the original resource registry when EOF is observed;
preview limits never discard retained bytes.

Commands consume the earlier of the tool timeout and the original signed execution
deadline. Preparation and execution share that clock, including the normal-exit
check. The cleanup tail cannot grant more execution time.
Stop confirmation and leader reaping share the first cleanup deadline across
explicit cleanup and destruction. A failed stop still attempts bounded reaping;
successful reaping cannot erase the original stop failure.

File mutation dispatches use the same bound execution control and resource registry.
The file owner retains the actual predecessor before replacement and the exact written
bytes after replacement under the original dispatch's Before/After roles. Receipt
materialization accepts these immutable references only; it never rereads a workspace
path to manufacture a snapshot.
