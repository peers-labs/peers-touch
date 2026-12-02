# Desktop MCP execution

`mod.rs` owns the actor-scoped encrypted configuration, execution policy,
Station projection boundary and tool-result admission.

`http.rs` owns the bounded, cancellable HTTP/SSE exchange. `contents.rs`
normalizes the admitted wire contents into proto-defined text and retained
resource references. `tests.rs` exercises these original boundaries.
`mod.rs` declares these modules directly. Inline transport/content copies or
an inline test module would disconnect the existing owners and their original
media-byte and MIME regression tests.

`stdio.rs` owns one admitted stdio exchange. It uses the existing shell
`ProcessTree` and owns both pipe workers. The supervisor observes the original
execution control and deadline. Unix pipe workers use the command owner's
nonblocking I/O primitive and close their own endpoints on Stop or deadline.
Initialization must succeed before the writer sends the initialized
notification and final request. Every exit stops/reaps the process tree before
joining both workers, including a server that never consumes stdin.
The Unix owner contains the isolated process group; an escaped descendant cannot
block local cleanup, but group termination does not prove that descendant stopped.
Failure to reap the leader or join a worker cannot produce a successful result.

Transport bytes never authorize local file or URI reads. Normalized resources
are captured by the existing execution control into its exact-source L2
resource registry.
