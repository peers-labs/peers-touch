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
    let manifest = match plugins::parse_plugin_manifest(&content, &source) {
        Ok(manifest) => manifest,
        Err(error) => return AppResult::fail(ErrorCode::InvalidArgument, error, None),
    };
    if manifest.plugin_id != skill.identifier || Some(&manifest.version) != skill.version.as_ref() {
        return invalid_argument("MARKETPLACE_PLUGIN_IDENTITY_MISMATCH");
    }
    let installed = plugins::install_plugin_from_content(
        &content, &source, Some(market_id.clone()), Some(skill.file_path.clone()),
    );
    if !installed.ok {
        return installed;
    }
    let readback = plugins::capabilities(actor_ptid).is_ok_and(|entries| {
        manifest.tools.iter().all(|tool| entries.iter().any(|entry| {
            serde_json::from_slice::<Value>(&entry.definition).is_ok_and(|definition|
                definition["plugin_id"] == manifest.plugin_id
                    && definition["package_version"] == manifest.version
                    && definition["tool_name"] == tool.name
            )
        }))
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
    let Some(payload) = installed.data else {
        return AppResult::fail(ErrorCode::InternalError, "MARKETPLACE_TARGET_READBACK_FAILED", None);
    };
    let mut value: Value = match serde_json::from_str(&payload.status) {
        Ok(value) => value,
        Err(_) => return AppResult::fail(ErrorCode::InternalError, "MARKETPLACE_TARGET_READBACK_FAILED", None),
    };
    value["scanVerdict"] = json!(skill.scan_verdict);
    value["targetAuthority"] = json!("desktop-plugin");
    value["targetReadback"] = json!(true);
    success_payload("skills_market_install", value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signed_market_plugin_installs_and_uninstalls_through_original_owners() {
        plugins::tests::with_temp_storage_root(|| {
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
            assert!(plugins::capabilities(actor).unwrap().is_empty());
            let mut acknowledged = input;
            acknowledged.risk_acknowledged = Some(true);
            assert!(!skills_market_install(&client, actor, acknowledged.clone(), "").ok);
            let installed = skills_market_install(&client, actor, acknowledged.clone(), "actor-session");
            assert!(installed.ok, "{installed:?}");
            let entries = plugins::capabilities(actor).unwrap();
            assert_eq!(entries.len(), 1);
            let detail = skills_market_detail(actor, acknowledged.clone());
            let detail: Value = serde_json::from_str(&detail.data.unwrap().status).unwrap();
            assert_eq!(detail["targetAuthority"], "desktop-plugin");
            assert!(skills_market_uninstall(&client, actor, acknowledged, "actor-session").ok);
            assert!(plugins::capabilities(actor).unwrap().is_empty());
            market_store().lock().unwrap().sources.retain(|item| item.id != registration.source_id);
        });
    }
}
