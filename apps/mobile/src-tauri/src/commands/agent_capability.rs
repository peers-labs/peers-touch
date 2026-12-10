use tauri::{AppHandle, Manager, Runtime};

use crate::error::{MobileError, MobileResult};
use crate::runtime::agent_capability::{CapabilityStatus, MobileAgentCapabilityRuntime};

#[tauri::command]
pub async fn agent_capability_start<R: Runtime>(app: AppHandle<R>) -> MobileResult<CapabilityStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<MobileAgentCapabilityRuntime>().start(app.clone())
            .map_err(MobileError::reliability)
    }).await.map_err(|_| MobileError::reliability("CLIENT_CAPABILITY_RUNTIME_UNAVAILABLE"))?
}

#[tauri::command]
pub async fn agent_capability_stop<R: Runtime>(app: AppHandle<R>) -> MobileResult<()> {
    let runtime = app.state::<MobileAgentCapabilityRuntime>();
    runtime.fence().map_err(MobileError::reliability)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<MobileAgentCapabilityRuntime>()
            .stop(client_capability_core::proto::ClientCapabilityLeaseRevokeReason::WorkerShutdown)
            .map_err(MobileError::reliability)
    }).await.map_err(|_| MobileError::reliability("CLIENT_CAPABILITY_RUNTIME_UNAVAILABLE"))?
}
