use std::sync::Arc;
use tauri::{AppHandle, Manager, Runtime};

use crate::messaging::engine::{MobileMessagingEngine, SecureContentRuntimeIdentity};
use crate::messaging::lifecycle::MobileMessagingRuntime;
use crate::platform::lifecycle_bridge::with_visible_generation;
use crate::platform::secure_storage::SecureStorage;
use crate::runtime::oauth::session::{
    current_authenticated_native_session, AuthenticatedNativeSession,
};
use crate::runtime::oauth::OAuthCoordinator;
use crate::runtime::reliability::{ActiveReliabilityScope, ReliabilityRuntime};

pub(super) struct NativeIdentity<R: Runtime> {
    pub app: AppHandle<R>,
    pub engine: Arc<MobileMessagingEngine>,
    pub scope: Arc<ActiveReliabilityScope>,
    pub session: AuthenticatedNativeSession,
    pub signer: SecureContentRuntimeIdentity,
    auth_revision: u64,
    os_generation: u64,
    reliability_generation: u64,
}

impl<R: Runtime> NativeIdentity<R> {
    pub fn publication_versions(&self) -> (u64, u64) {
        (self.auth_revision, self.os_generation)
    }

    /// Called inside an original business owner's OAuth/visibility/engine
    /// publication lock. Never reacquire those non-reentrant locks here.
    pub fn validate_reliability_scope(&self) -> Result<(), String> {
        let scope = self.app.state::<ReliabilityRuntime>()
            .active_for_admission(self.session.station_peer_id(), self.session.actor_ptid())
            .map_err(|_| "CLIENT_CAPABILITY_NATIVE_ADMISSION_CLOSED")?;
        if !Arc::ptr_eq(&scope, &self.scope) || scope.runtime_generation() != self.reliability_generation {
            return Err("CLIENT_CAPABILITY_NATIVE_ADMISSION_CLOSED".into());
        }
        Ok(())
    }

    pub fn admit(app: AppHandle<R>) -> Result<Self, String> {
        let stale = "CLIENT_CAPABILITY_NATIVE_ADMISSION_CLOSED".to_string();
        app.state::<OAuthCoordinator>().with_read_admission(None, stale.clone(), |auth_revision| {
            with_visible_generation(None, stale.clone(), |os_generation| {
                let session = current_authenticated_native_session(&app.state::<SecureStorage>())
                    .map_err(|_| stale.clone())?;
                let messaging = app.state::<MobileMessagingRuntime>();
                let engine = messaging.active_engine(session.station_peer_id(), session.actor_ptid())
                    .map_err(|_| stale.clone())?;
                messaging.with_live_engine(&engine, stale.clone(), || {
                    let signer = engine.secure_content_runtime_identity()?;
                    super::CapabilityTransport::new(&session, &signer)?;
                    let scope = app.state::<ReliabilityRuntime>()
                        .active_for_admission(session.station_peer_id(), session.actor_ptid())
                        .map_err(|error| error.to_string())?;
                    let reliability_generation = scope.runtime_generation();
                    Ok(Self { app: app.clone(), engine: engine.clone(), scope, session, signer,
                        auth_revision, os_generation, reliability_generation })
                })
            })
        })
    }

    /// Keep an OS operation under the original synchronous native publication
    /// boundary. Network calls never run inside these account/lifecycle locks.
    pub fn with_admission<T>(&self, action: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
        let stale = "CLIENT_CAPABILITY_NATIVE_ADMISSION_CLOSED".to_string();
        self.app.state::<OAuthCoordinator>()
            .with_read_admission(Some(self.auth_revision), stale.clone(), |_| {
                with_visible_generation(Some(self.os_generation), stale.clone(), |_| {
                    let session = current_authenticated_native_session(&self.app.state::<SecureStorage>())
                        .map_err(|_| stale.clone())?;
                    if session.session_id() != self.session.session_id()
                        || session.station_peer_id() != self.session.station_peer_id()
                        || session.station_origin() != self.session.station_origin()
                        || session.actor_ptid() != self.session.actor_ptid()
                        || session.device_id() != self.session.device_id()
                        || session.lifecycle_generation() != self.session.lifecycle_generation()
                        || session.access_token() != self.session.access_token()
                    {
                        return Err(stale.clone());
                    }
                    self.validate_reliability_scope()?;
                    self.app.state::<MobileMessagingRuntime>()
                        .with_live_engine(&self.engine, stale.clone(), action)
                })
            })
    }
}
