use super::*;

/// Deliver a signature-verified catalog package to the existing local store.
/// This records installation only; Agent binding and approval remain Station-owned.
pub(super) fn install(
    actor_ptid: &str,
    target_agent_id: String,
    market_id: String,
    catalog_revision: String,
    skill: MarketSkill,
    source: String,
    token: &str,
) -> AppResult<StubPayload> {
    if token.trim().is_empty() || !actor_ptid.starts_with("ptid:") {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let content = match skill.artifact_text() {
        Ok(content) => content,
        Err(error) => return AppResult::fail(ErrorCode::InvalidArgument, error, None),
    };
    let manifest = match crate::application::extensibility::migration::legacy_manifest::parse_plugin_manifest(&content, &source) {
        Ok(manifest) => manifest,
        Err(error) => return AppResult::fail(ErrorCode::InvalidArgument, error, None),
    };
    if manifest.plugin_id != skill.identifier || Some(&manifest.version) != skill.version.as_ref() {
        return invalid_argument("MARKETPLACE_PLUGIN_IDENTITY_MISMATCH");
    }

    // Write + readback through the unified kernel.
    let root = match crate::application::extensibility::cutover::plugins_root() {
        Ok(root) => root,
        Err(error) => return AppResult::fail(ErrorCode::InternalError, error, None),
    };
    let store = crate::application::extensibility::install::records::PluginSourceStore::new(&root);
    let installed = match crate::application::extensibility::migration::legacy_market::install_market_package(
        &store,
        &content,
        Some(market_id.clone()),
        Some(skill.file_path.clone()),
    ) {
        Ok(installed) => installed,
        Err(error) => return AppResult::fail(ErrorCode::InvalidArgument, error, None),
    };
    let capabilities =
        crate::application::extensibility::migration::legacy_executor::list_imported_capabilities(
            &store,
            actor_ptid,
        )
        .unwrap_or_default();
    let readback = manifest.tools.iter().all(|tool| {
        capabilities.iter().any(|capability| {
            serde_json::from_slice::<Value>(&capability.definition_bytes)
                .is_ok_and(|definition: Value| {
                    definition["plugin_id"] == manifest.plugin_id
                        && definition["package_version"] == manifest.version
                        && definition["tool_name"] == tool.name
                })
        })
    });
    let base_payload = json!({
        "id": installed.raw_plugin_id,
        "identifier": installed.raw_plugin_id,
        "name": installed.name,
        "isNew": installed.is_new,
        "packageType": "plugin",
        "scanVerdict": "manifest-validated"
    });
    if !readback {
        return AppResult::fail(ErrorCode::InternalError, "MARKETPLACE_TARGET_READBACK_FAILED", None);
    }
    if let Err(error) = record_market_install(MarketInstallRecord {
        market_id, file_path: skill.file_path, agent_id: target_agent_id,
        library_scope: model::agent::SkillLibraryScope::Unspecified as i32,
        owner_ptid: actor_ptid.to_string(), skill_id: manifest.plugin_id.clone(),
        installed_at: current_millis().to_string(), source,
        scan_verdict: skill.scan_verdict.clone(), package_type: Some("plugin".into()),
        package_id: skill.identifier.clone(), package_version: manifest.version,
        catalog_revision, artifact_sha256: skill.content_hash,
        target_authority: "desktop-plugin".into(),
        last_readback_at: current_millis().to_string(), revoked_at: skill.revoked_at,
    }) {
        return error;
    }
    let mut value = base_payload;
    value["scanVerdict"] = json!(skill.scan_verdict);
    value["targetAuthority"] = json!("desktop-plugin");
    value["targetReadback"] = json!(true);
    success_payload("skills_market_install", value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::extensibility::test_support;

    fn kernel_capability_count(actor: &str) -> usize {
        let root = crate::application::extensibility::cutover::plugins_root().unwrap();
        let store =
            crate::application::extensibility::install::records::PluginSourceStore::new(&root);
        crate::application::extensibility::migration::legacy_executor::list_imported_capabilities(
            &store,
            actor,
        )
        .unwrap()
        .len()
    }

    #[test]
    fn signed_market_plugin_installs_and_uninstalls_through_kernel() {
        test_support::with_temp_storage_root(|| {
            let (registration, envelope) = trusted_catalog::tests::signed_plugin_catalog();
            let verified = verify_catalog(&registration, &envelope).unwrap();
            let mut source = MarketStore::default().sources.remove(0);
            source.id = registration.source_id.clone();
            source.apply_verified_catalog(verified, envelope, CATALOG_SYNC_FRESH_VERIFIED, None);
            let file_path = source.skills[0].file_path.clone();
            market_store().lock().unwrap().sources.push(source);
            let input = SkillMarketDetailInput {
                market_id: registration.source_id.clone(), file_path: file_path.clone(),
                agent_id: Some("plugin-test-agent".into()), risk_acknowledged: Some(false),
                library_scope: None,
            };
            let client = StationClient::testing_unavailable();
            let actor = "ptid:person:plugin-owner";
            assert!(!skills_market_install(&client, actor, input.clone(), "actor-session").ok);
            assert_eq!(kernel_capability_count(actor), 0);
            let mut acknowledged = input;
            acknowledged.risk_acknowledged = Some(true);
            assert!(!skills_market_install(&client, actor, acknowledged.clone(), "").ok);
            let installed = skills_market_install(&client, actor, acknowledged.clone(), "actor-session");
            assert!(installed.ok, "{installed:?}");
            assert_eq!(kernel_capability_count(actor), 1);
            let detail = skills_market_detail(actor, acknowledged.clone());
            let detail: Value = serde_json::from_str(&detail.data.unwrap().status).unwrap();
            assert_eq!(detail["targetAuthority"], "desktop-plugin");
            assert!(skills_market_uninstall(&client, actor, acknowledged, "actor-session").ok);
            assert_eq!(kernel_capability_count(actor), 0);
            market_store().lock().unwrap().sources.retain(|item| item.id != registration.source_id);
        });
    }
}
