use super::group::MlsGroupManager;
use crate::contracts::CryptoEndpoint;
use crate::proto::actor_device_ref;
use crate::proto::key_exchange::{CountMlsKeyPackagesRequest, UploadMlsKeyPackageRequest};
use crate::store::MlsKeyPackageRepository;
use std::sync::Arc;

const MLS_KEY_PACKAGE_TARGET_COUNT: usize = 5;

pub trait MlsKeyPackageTransport: Send + Sync {
    fn count(&self, request: &CountMlsKeyPackagesRequest) -> Result<i64, String>;
    fn upload(&self, request: &UploadMlsKeyPackageRequest) -> Result<(), String>;
}

pub struct MlsKeyPackagePublisher<R> {
    store: Arc<R>,
    manager: Arc<MlsGroupManager>,
    endpoint: CryptoEndpoint,
}

impl<R: MlsKeyPackageRepository> MlsKeyPackagePublisher<R> {
    pub fn new(
        store: Arc<R>,
        manager: Arc<MlsGroupManager>,
        endpoint: CryptoEndpoint,
    ) -> Result<Self, String> {
        if endpoint.ptid.trim().is_empty() || endpoint.device_id.trim().is_empty() {
            return Err("messaging MLS KeyPackage publisher requires endpoint".to_string());
        }
        Ok(Self {
            store,
            manager,
            endpoint,
        })
    }

    pub fn publish<T: MlsKeyPackageTransport>(
        &self,
        now_unix_ms: i64,
        transport: &T,
    ) -> Result<(), String> {
        self.upload_pending(transport)?;
        let available = transport.count(&CountMlsKeyPackagesRequest {
            device: Some(actor_device_ref(
                &self.endpoint.ptid,
                &self.endpoint.device_id,
            )),
        })?;
        if available < 0 {
            return Err("messaging MLS KeyPackage inventory count is invalid".to_string());
        }
        if available < MLS_KEY_PACKAGE_TARGET_COUNT as i64 {
            self.generate_fresh_batch(
                now_unix_ms,
                MLS_KEY_PACKAGE_TARGET_COUNT - available as usize,
            )?;
            self.upload_pending(transport)?;
        }
        Ok(())
    }

    fn upload_pending<T: MlsKeyPackageTransport>(&self, transport: &T) -> Result<(), String> {
        for package in self.store.pending_mls_key_packages()? {
            transport.upload(&UploadMlsKeyPackageRequest {
                device: Some(actor_device_ref(
                    &self.endpoint.ptid,
                    &self.endpoint.device_id,
                )),
                key_package: package.data,
            })?;
            self.store
                .complete_mls_key_package_publication(&package.package_id)?;
        }
        Ok(())
    }

    fn generate_fresh_batch(&self, now_unix_ms: i64, count: usize) -> Result<(), String> {
        if now_unix_ms <= 0 {
            return Err("messaging MLS KeyPackage generation time is invalid".to_string());
        }
        let previous_pool = self.manager.export_pending_join_providers()?;
        let packages = (0..count)
            .map(|_| self.manager.generate_key_package())
            .collect::<Result<Vec<_>, _>>()?;
        let provider_pool = self.manager.export_pending_join_providers()?;
        if let Err(error) =
            self.store
                .install_fresh_mls_key_packages(&packages, &provider_pool, now_unix_ms)
        {
            self.manager
                .import_pending_join_providers(&previous_pool)
                .map_err(|rollback| {
                    format!(
                        "messaging MLS KeyPackage persistence failed: {error}; provider rollback failed: {rollback}"
                    )
                })?;
            return Err(error);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contracts::PendingMlsKeyPackage;
    use crate::crypto::identity::IdentityKeyPair;
    use crate::identity::generate_fresh_device_identity;
    use crate::proto::actor_device_ptid;
    use sha2::{Digest, Sha256};
    use std::sync::Mutex;

    #[derive(Default)]
    struct RecordingTransport {
        requests: Mutex<Vec<UploadMlsKeyPackageRequest>>,
        fail_first: Mutex<bool>,
        available: Mutex<i64>,
        count_error: Mutex<Option<String>>,
        count_requests: Mutex<Vec<CountMlsKeyPackagesRequest>>,
    }

    impl MlsKeyPackageTransport for RecordingTransport {
        fn count(&self, request: &CountMlsKeyPackagesRequest) -> Result<i64, String> {
            self.count_requests.lock().unwrap().push(request.clone());
            if let Some(error) = self.count_error.lock().unwrap().as_ref() {
                return Err(error.clone());
            }
            Ok(*self.available.lock().unwrap())
        }

        fn upload(&self, request: &UploadMlsKeyPackageRequest) -> Result<(), String> {
            self.requests.lock().unwrap().push(request.clone());
            let mut fail = self.fail_first.lock().unwrap();
            if *fail {
                *fail = false;
                return Err("network".to_string());
            }
            *self.available.lock().unwrap() += 1;
            Ok(())
        }
    }

    struct StoredKeyPackage {
        package: PendingMlsKeyPackage,
        published: bool,
    }

    struct TestRepositoryState {
        active_enrollment: bool,
        fail_install: bool,
        provider_pool: Option<Vec<u8>>,
        packages: Vec<StoredKeyPackage>,
    }

    struct TestKeyPackageRepository {
        state: Mutex<TestRepositoryState>,
    }

    impl TestKeyPackageRepository {
        fn new(active_enrollment: bool) -> Self {
            Self {
                state: Mutex::new(TestRepositoryState {
                    active_enrollment,
                    fail_install: false,
                    provider_pool: None,
                    packages: Vec::new(),
                }),
            }
        }

        fn fail_install(&self) {
            self.state.lock().unwrap().fail_install = true;
        }

        fn provider_pool(&self) -> Option<Vec<u8>> {
            self.state.lock().unwrap().provider_pool.clone()
        }
    }

    impl MlsKeyPackageRepository for TestKeyPackageRepository {
        fn has_mls_key_packages(&self) -> Result<bool, String> {
            Ok(!self.state.lock().unwrap().packages.is_empty())
        }

        fn install_fresh_mls_key_packages(
            &self,
            packages: &[Vec<u8>],
            provider_pool_state: &[u8],
            _created_at_unix_ms: i64,
        ) -> Result<(), String> {
            let mut state = self.state.lock().unwrap();
            if !state.active_enrollment {
                return Err(
                    "messaging MLS KeyPackages require active device enrollment".to_string()
                );
            }
            if state.fail_install {
                return Err("persistence".to_string());
            }
            state.provider_pool = Some(provider_pool_state.to_vec());
            state.packages.extend(
                packages
                    .iter()
                    .map(|data| StoredKeyPackage {
                        package: PendingMlsKeyPackage {
                            package_id: hex::encode(Sha256::digest(data)),
                            data: data.clone(),
                        },
                        published: false,
                    })
                    .collect::<Vec<_>>(),
            );
            Ok(())
        }

        fn pending_mls_key_packages(&self) -> Result<Vec<PendingMlsKeyPackage>, String> {
            let mut packages = self
                .state
                .lock()
                .unwrap()
                .packages
                .iter()
                .filter(|stored| !stored.published)
                .map(|stored| stored.package.clone())
                .collect::<Vec<_>>();
            packages.sort_by(|left, right| left.package_id.cmp(&right.package_id));
            Ok(packages)
        }

        fn complete_mls_key_package_publication(&self, package_id: &str) -> Result<(), String> {
            let mut state = self.state.lock().unwrap();
            let package = state
                .packages
                .iter_mut()
                .find(|stored| stored.package.package_id == package_id && !stored.published)
                .ok_or_else(|| {
                    "messaging MLS KeyPackage publication was not applied".to_string()
                })?;
            package.published = true;
            Ok(())
        }
    }

    fn publisher(
        store: Arc<TestKeyPackageRepository>,
        seed: [u8; 32],
    ) -> (
        MlsKeyPackagePublisher<TestKeyPackageRepository>,
        Arc<MlsGroupManager>,
    ) {
        let identity = IdentityKeyPair::from_seed(&seed);
        let fresh = generate_fresh_device_identity("ptid:alice", identity.seed_bytes(), 1).unwrap();
        let certificate_device = fresh
            .enrollment
            .certificate
            .device
            .as_ref()
            .expect("fresh identity must include a device");
        assert_eq!(actor_device_ptid(certificate_device).unwrap(), "ptid:alice");
        let device_id = certificate_device.device_id.clone();
        let manager = Arc::new(MlsGroupManager::new());
        manager
            .actor_identity()
            .init("ptid:alice", &device_id)
            .unwrap();
        let publisher = MlsKeyPackagePublisher::new(
            store,
            manager.clone(),
            CryptoEndpoint {
                ptid: "ptid:alice".to_string(),
                device_id,
            },
        )
        .unwrap();
        (publisher, manager)
    }

    #[test]
    fn mls_keypackage_retry_reuses_bytes_and_provider_pool_survives_restart() {
        let store = Arc::new(TestKeyPackageRepository::new(true));
        let (publisher, _) = publisher(store.clone(), [9; 32]);
        let transport = RecordingTransport {
            fail_first: Mutex::new(true),
            ..Default::default()
        };

        assert!(publisher.publish(10_000, &transport).is_err());
        assert_eq!(store.pending_mls_key_packages().unwrap().len(), 5);
        publisher.publish(20_000, &transport).unwrap();
        assert!(store.pending_mls_key_packages().unwrap().is_empty());
        assert!(store.provider_pool().is_some_and(|state| !state.is_empty()));
        let requests = transport.requests.lock().unwrap();
        assert_eq!(requests.len(), 6);
        assert_eq!(requests[0], requests[1]);
        assert_eq!(*transport.available.lock().unwrap(), 5);
        assert_eq!(transport.count_requests.lock().unwrap().len(), 2);
    }

    #[test]
    fn mls_keypackages_replenish_consumed_inventory_without_republishing_history() {
        let store = Arc::new(TestKeyPackageRepository::new(true));
        let (publisher, manager) = publisher(store.clone(), [12; 32]);
        let transport = RecordingTransport::default();
        publisher.publish(10_000, &transport).unwrap();
        assert!(store.has_mls_key_packages().unwrap());
        let first = transport.requests.lock().unwrap().clone();
        *transport.available.lock().unwrap() = 0;

        publisher.publish(20_000, &transport).unwrap();
        let requests = transport.requests.lock().unwrap();
        assert_eq!(requests.len(), 10);
        assert!(requests[5..].iter().all(|package| !first.contains(package)));
        assert_eq!(*transport.available.lock().unwrap(), 5);
        assert!(store.pending_mls_key_packages().unwrap().is_empty());
        let restored = MlsGroupManager::new();
        assert_eq!(
            restored
                .import_pending_join_providers(&store.provider_pool().unwrap())
                .unwrap(),
            10
        );
        assert_eq!(
            manager.export_pending_join_providers().unwrap(),
            store.provider_pool().unwrap()
        );
        for request in transport.count_requests.lock().unwrap().iter() {
            assert_eq!(request.device, first[0].device);
        }
        let device = first[0].device.as_ref().unwrap();
        let identity = manager
            .actor_identity()
            .export("ptid:alice", &device.device_id)
            .unwrap();
        restored
            .actor_identity()
            .import("ptid:alice", &device.device_id, &identity)
            .unwrap();
        let creator = MlsGroupManager::new();
        creator
            .actor_identity()
            .init("ptid:bob", "bob-device")
            .unwrap();
        let created = creator
            .create_group(
                "delayed-welcome",
                &[crate::mls::group::MlsMemberKeyPackage {
                    ptid: "ptid:alice".to_string(),
                    device_id: device.device_id.clone(),
                    key_package: first[0].key_package.clone(),
                }],
            )
            .unwrap();
        restored
            .prepare_received_welcome(
                "delayed-welcome",
                &created.welcome_bytes,
                &[crate::proto::chat::MembershipTransitionChange {
                    ptid: "ptid:alice".to_string(),
                    device_id: device.device_id.clone(),
                    action: crate::proto::chat::MembershipTransitionAction::Add as i32,
                    ..Default::default()
                }],
            )
            .expect("a consumed old package must still decrypt its delayed Welcome after restart");
    }

    #[test]
    fn mls_keypackages_fill_only_the_inventory_deficit() {
        let store = Arc::new(TestKeyPackageRepository::new(true));
        let (publisher, _) = publisher(store, [13; 32]);
        let transport = RecordingTransport::default();
        publisher.publish(10_000, &transport).unwrap();
        *transport.available.lock().unwrap() = 3;
        publisher.publish(20_000, &transport).unwrap();
        publisher.publish(30_000, &transport).unwrap();
        assert_eq!(transport.requests.lock().unwrap().len(), 7);
        assert_eq!(*transport.available.lock().unwrap(), 5);
    }

    #[test]
    fn mls_keypackages_count_failure_or_negative_count_does_not_generate() {
        for count_error in [Some("network".to_string()), None] {
            let store = Arc::new(TestKeyPackageRepository::new(true));
            let (publisher, manager) = publisher(store.clone(), [14; 32]);
            let previous_pool = manager.export_pending_join_providers().unwrap();
            let transport = RecordingTransport {
                available: Mutex::new(-1),
                count_error: Mutex::new(count_error),
                ..Default::default()
            };
            assert!(publisher.publish(10_000, &transport).is_err());
            assert!(transport.requests.lock().unwrap().is_empty());
            assert!(!store.has_mls_key_packages().unwrap());
            assert_eq!(
                manager.export_pending_join_providers().unwrap(),
                previous_pool
            );
        }
    }

    #[test]
    fn mls_keypackage_replenishment_failure_preserves_existing_join_providers() {
        let store = Arc::new(TestKeyPackageRepository::new(true));
        let (publisher, manager) = publisher(store.clone(), [15; 32]);
        let transport = RecordingTransport::default();
        publisher.publish(10_000, &transport).unwrap();
        let previous_pool = manager.export_pending_join_providers().unwrap();
        store.fail_install();
        *transport.available.lock().unwrap() = 0;

        assert!(publisher.publish(20_000, &transport).is_err());
        assert_eq!(transport.requests.lock().unwrap().len(), 5);
        assert_eq!(
            manager.export_pending_join_providers().unwrap(),
            previous_pool
        );
        assert_eq!(store.provider_pool().unwrap(), previous_pool);
    }

    #[test]
    fn mls_keypackage_replenishment_upload_retry_reuses_the_pending_batch() {
        let store = Arc::new(TestKeyPackageRepository::new(true));
        let (publisher, manager) = publisher(store.clone(), [16; 32]);
        let transport = RecordingTransport::default();
        publisher.publish(10_000, &transport).unwrap();
        *transport.available.lock().unwrap() = 0;
        *transport.fail_first.lock().unwrap() = true;
        assert!(publisher.publish(20_000, &transport).is_err());
        let pending_pool = manager.export_pending_join_providers().unwrap();

        publisher.publish(30_000, &transport).unwrap();
        let requests = transport.requests.lock().unwrap();
        assert_eq!(requests.len(), 11);
        assert_eq!(requests[5], requests[6]);
        assert_eq!(*transport.available.lock().unwrap(), 5);
        assert!(store.pending_mls_key_packages().unwrap().is_empty());
        assert_eq!(
            manager.export_pending_join_providers().unwrap(),
            pending_pool
        );
    }

    #[test]
    fn mls_keypackages_cannot_be_generated_before_active_enrollment() {
        let store = Arc::new(TestKeyPackageRepository::new(false));
        let (publisher, _) = publisher(store, [10; 32]);

        assert!(publisher
            .publish(10_000, &RecordingTransport::default())
            .is_err());
    }

    #[test]
    fn mls_keypackage_persistence_failure_rolls_back_provider_pool() {
        let store = Arc::new(TestKeyPackageRepository::new(true));
        store.fail_install();
        let (publisher, manager) = publisher(store, [11; 32]);
        let previous_pool = manager.export_pending_join_providers().unwrap();

        assert!(publisher
            .publish(10_000, &RecordingTransport::default())
            .is_err());
        assert_eq!(
            manager.export_pending_join_providers().unwrap(),
            previous_pool
        );
    }
}
