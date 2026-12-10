# Linux Native Desktop Cell Image

This image provides the supported userland for `desktop-linux-native`:

- Ubuntu 24.04 base pinned by OCI digest.
- WebKitGTK 4.1 and the Tauri Linux build dependencies.
- Node, pnpm, Go 1.26.11, Rust 1.95.0, Cargo, Python, and protobuf build tools. The Go
  toolchain image is pinned by its official OCI digest. The pinned
  Cua worker's shared crates require Rust 1.95; the image selects that compiler
  for both the worker and Desktop before the immutable build starts.
- Chrome for Testing with a pinned version and archive SHA-256, installed under
  `/opt/chrome-for-testing` and exposed as `google-chrome` on the actor's PATH.
  The archive uses the npm distribution mirror; `CHROME_DIST_URL` may select
  another source while retaining the declared version and checksum.
- A persistent Xorg dummy output at `1920x1080`.
- Openbox, DBus, GNOME Keyring, XSettings, XTest/EWMH tools, screenshots, and x11vnc.
- Zenity as the native file chooser fallback when no desktop portal service is
  available in the isolated Xorg session.
- Mousepad as the real system text editor, with MIME defaults for plain text,
  Markdown and CSV. Product file opening continues through `xdg-open`; native
  Journeys observe the opened document window and copy its actual text.
- Noto CJK fonts for Chinese text in the Desktop and system editor. The image
  build checks the installed Chinese font catalog with `fc-list`.

`entrypoint.sh` is the in-container process supervisor. It starts Xorg, DBus,
keyring, Openbox, XSettings, and the loopback-only observer, then terminates them in
reverse order. `remote_control.py` launches actor-scoped Desktop processes and
injects the same run-owned D-Bus session address into Native adapter commands so
AT-SPI observes the actor windows in that Xorg session.

The same session owns `xsettings.conf` and the settings process recorded in
`ready.json`. GTK consumes its real `Gtk/EnableAnimations` value. Changing
the configuration and sending SIGHUP updates running GTK clients; the caller
restores the previous value after its check. GSettings does not publish this
preference in an Openbox session. Settings readiness and process liveness are
part of the original session supervisor and container cleanup.

The image checks the real Chrome executable version and the installed editor's
Markdown file association during its build. Browser
journeys launch that executable through the existing Desktop browser host and
CDP session; the browser's availability check remains owned by the product.

`remote_control.py` is copied from the exact Git checkout into the run directory
before it starts the detached TTL reaper. The run-bound copy owns the lease,
stale-run cleanup, and bounded run-directory retention even after the shared
checkout changes. Cleanup fails closed and retains lease metadata if a
container, port, source checkout, or run directory cannot be released.
Actor WebDriver and gateway ports are allocated from the runtime-cell profile
range, independently of the business runner's local logical ports. Actor launch
fails before process creation when either remote port is already owned, so a
persistent Desktop on the same host cannot be mistaken for a runtime-cell actor.
Concurrent worktrees on one host select a distinct `PT_ACCEPTANCE_CELL_IDENTITY`
in their Linux Cell Profile, alongside distinct `PT_ACCEPTANCE_CELL_RUNTIME_ROOT`,
`PT_ACCEPTANCE_CELL_CACHE_ROOT`, display and port ranges. The identity determines
both the runtime container (`pt-acceptance-<identity>`) and its build container.
The Acceptance binary uses `com.peers.touch.acceptance.<identity>` as its
application identifier, independently of development and installed clients.
It defaults to `desktop-linux-native`; the platform contract and Gate selection
stay `desktop-linux-native`. Each deployment descriptor also binds its own source
directory. A task must never clean up another identity's containers or source.
The native binary build prepares the pinned official Cua worker through the
same producer used by Desktop development before Cargo consumes its resources.
Its verified worker and manifest are copied into the run's native resource
directory before source cleanup; the launched app reads that resource pair.
The same build invokes the canonical Go native runtime producer for Linux amd64.
It copies the original helper into the run's `lib/peers-touch-desktop/native-runtime`
directory before Cargo binds that exact executable against its target. The
producer records the copied SHA-256 and target in the Cell's owned state.
Container identity is passed from readiness to manifest readback, retaining the
same Profile-selected container throughout its lifecycle.
Persistent Git and build caches are outside run directories and are never
mounted into source identity checks. The pinned pnpm payload lives in the
immutable image under `COREPACK_HOME`; mutable XDG cache state cannot replace
the declared toolchain. Retention removes a top-level cache unit only when its
entire tree is stale. It never deletes individual files from a live package
manager cache.

The image may be pulled through a profile-selected registry mirror, but the
base reference must preserve the canonical digest declared by `Containerfile`.
