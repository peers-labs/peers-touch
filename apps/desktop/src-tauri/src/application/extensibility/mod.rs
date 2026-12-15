//! UEA local extensibility plane (Desktop host).
//!
//! This module is the Desktop slice of the unified extensibility architecture
//! (`docs/architecture/shared/extensibility/module-layout.md` §4). It owns the
//! local install kernel, the in-process extension registry and host-side
//! policy. The durable install state lives in [`install`] and is the local
//! source of truth; the TS/AppletManager maps and UI stores are projections.
//!
//! The in-flight `application/plugin_sources` M1 prototype is absorbed here as
//! the install kernel rather than forked into a second install tree.

pub mod cutover;
pub mod delegation;
pub mod install;
pub mod migration;
pub mod projection;
pub mod runtime;
pub mod station_registration;

use std::sync::OnceLock;

/// Process-wide UEA install kernel. The Tauri command surface and the applet
/// network bridge share this single handle so records/locks are one source
/// of truth and the delegation binding reads the same revision the
/// Host→Station registration used.
pub fn shared_install_kernel() -> &'static install::PluginInstallKernel {
    static KERNEL: OnceLock<install::PluginInstallKernel> = OnceLock::new();
    KERNEL.get_or_init(|| {
        install::PluginInstallKernel::for_desktop_data()
            .expect("resolve desktop plugins data root for extensibility kernel")
    })
}

#[cfg(test)]
pub mod test_support;
