use crate::application::station_runtime::client::StationClient;
use crate::model::key_exchange::{
    CountMlsKeyPackagesRequest, CountMlsKeyPackagesResponse, UploadMlsKeyPackageRequest,
    UploadMlsKeyPackageResponse,
};
use messaging_core::mls::key_packages::MlsKeyPackageTransport;
use messaging_core::proto::actor_device_ptid;
use reqwest::Method;

pub struct StationMlsKeyPackageTransport {
    station_client: StationClient,
    token: String,
    device_id: String,
}

impl StationMlsKeyPackageTransport {
    pub fn new(
        station_client: StationClient,
        token: String,
        device_id: String,
    ) -> Result<Self, String> {
        if token.trim().is_empty() || device_id.trim().is_empty() {
            return Err(
                "messaging MLS KeyPackage transport requires token and device ID".to_string(),
            );
        }
        Ok(Self {
            station_client,
            token,
            device_id,
        })
    }
}

impl MlsKeyPackageTransport for StationMlsKeyPackageTransport {
    fn count(&self, request: &CountMlsKeyPackagesRequest) -> Result<i64, String> {
        let device = request
            .device
            .as_ref()
            .ok_or_else(|| "messaging MLS KeyPackage device is missing".to_string())?;
        actor_device_ptid(device)?;
        if device.device_id != self.device_id {
            return Err("messaging MLS KeyPackage endpoint binding mismatch".to_string());
        }
        self.station_client
            .request_proto_for_device::<CountMlsKeyPackagesRequest, CountMlsKeyPackagesResponse>(
                Method::GET,
                "/key-exchange/mls/key-package/count",
                &self.token,
                None,
                Some(request),
                &self.device_id,
            )
            .map(|response| response.count)
            .map_err(|error| error.to_string())
    }

    fn upload(&self, request: &UploadMlsKeyPackageRequest) -> Result<(), String> {
        let device = request
            .device
            .as_ref()
            .ok_or_else(|| "messaging MLS KeyPackage device is missing".to_string())?;
        actor_device_ptid(device)?;
        if device.device_id != self.device_id || request.key_package.is_empty() {
            return Err("messaging MLS KeyPackage endpoint binding mismatch".to_string());
        }
        self.station_client
            .request_proto_for_device::<UploadMlsKeyPackageRequest, UploadMlsKeyPackageResponse>(
                Method::POST,
                "/key-exchange/mls/key-package/upload",
                &self.token,
                None,
                Some(request),
                &self.device_id,
            )
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
}
