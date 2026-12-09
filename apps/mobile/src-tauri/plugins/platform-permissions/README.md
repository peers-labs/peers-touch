# Mobile platform permissions and actions

This plugin owns the existing Android/iOS permission observations, lifecycle
callbacks, media pickers and native system/file actions. Rust hosts provide
already-admitted requests; the plugin does not issue Agent grants or device keys.

`src/native_action_control.rs` retains a bounded process-local cancellation
observation for an admitted native action. The native main-thread callback
uses the application's C/JNI entry point to consume its random opaque handle
once. Stop, lease expiry and the execution deadline remain original runtime
facts. Timeout/unwind retires the handle; an unknown or repeated handle denies
the action. Native foreground-sequence and absolute deadline checks also apply.

Clipboard read is available only on the controlled native path. It reads at
most 64 KiB of plain text, never dereferences a clipboard URI, and does not
return clipboard data through the ordinary system-action command projection.
Clipboard write retains the existing `copy_text` owner and bound.

Camera reuses `pickMedia`. Optional capability sequence/control fields bind
one admitted launch to the native foreground observation. Its already-claimed
handle has a read-only live check while waiting; that check cannot launch
again. Native cancellation and expiry retire the original picker, and callback
request/controller matching prevents an old result from consuming a new
selection. Android retains the camera-induced activity stop only while this
owned presentation is live. Rust separately stops waiting when its original
worker/control retires, even when the native UI cannot run its callback.
Other UI actions and media/file actions retain their existing owners and contracts.

Plugin/Rust tests verify the observation and typed contracts. Android/iOS
linking, OS prompts, effects and callbacks still require native product checks.
