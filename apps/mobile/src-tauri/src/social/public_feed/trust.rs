use station_trust::actor_manifest::{proto::*, verify_actor_identity_manifest};

use crate::secure_content::proto::federation::v1::{
    ActorProfileEnvelope, FederationResolveView, ListFederationContextsResponse,
};
use crate::secure_content::transport::{
    canonical_federated_handle, pin_or_verify_station_key, verify_profile_envelope,
};

use super::*;

const PROOF: &str = "ACTOR_IDENTITY_INVALID_PROOF";

pub(super) async fn actor_root<R: Runtime>(
    app: &AppHandle<R>,
    ctx: &Context,
    actor: &str,
) -> Result<(String, Vec<u8>), String> {
    if actor.is_empty() || actor.len() > 256 {
        return Err(PROOF.into());
    }
    let request = GetActorEndpointManifestRequest {
        actor: Some(ActorRef {
            ptid: actor.into(),
            kind: ActorKind::Person as i32,
            ..Default::default()
        }),
    };
    let response: GetActorEndpointManifestResponse = ctx
        .request(
            app,
            "/actor/endpoint-manifest",
            &[],
            Some(request.encode_to_vec()),
        )
        .await?;
    let manifest = response.manifest.ok_or(PROOF)?;
    let identity = manifest.actor.as_ref().ok_or(PROOF)?;
    let home = &manifest.home_station_peer_id;
    if identity.ptid != actor || home.is_empty() {
        return Err(PROOF.into());
    }
    let handle = canonical_federated_handle(&identity.acct).ok_or(PROOF)?;
    let envelope = profile(app, ctx, home, &handle).await?;
    if envelope
        .profile
        .as_ref()
        .and_then(|p| p.peers_touch.as_ref())
        .map(|p| p.network_id.as_str())
        != Some(actor)
    {
        return Err(PROOF.into());
    }
    let now = now_ms()?;
    let key = verify_profile_envelope(&envelope, &handle, home, now).map_err(|_| PROOF)?;
    let root = verify_actor_identity_manifest(
        &manifest,
        &key.key_id,
        key.verifying_key.as_bytes(),
        actor,
        now,
    )?;
    ctx.publish(app, || {
        pin_or_verify_station_key(&app.state::<SecureStorage>(), home, &key).map_err(|_| PROOF)?;
        Ok((home.clone(), root))
    })
}

async fn profile<R: Runtime>(
    app: &AppHandle<R>,
    ctx: &Context,
    home: &str,
    handle: &str,
) -> Result<ActorProfileEnvelope, String> {
    if home == ctx.session.station_peer_id() {
        return ctx
            .request(
                app,
                "/actor/federation/profile",
                &[("handle", handle)],
                None,
            )
            .await;
    }
    let contexts: ListFederationContextsResponse = ctx
        .request(app, "/sub-federation/contexts", &[], None)
        .await?;
    if contexts.contexts.len() > 32 {
        return Err(PROOF.into());
    }
    for context in contexts.contexts {
        if context.status != "active" || context.federation_id.trim().is_empty() {
            continue;
        }
        let view: FederationResolveView = match ctx
            .request(
                app,
                "/actor/federation/resolve",
                &[
                    ("federation_id", &context.federation_id),
                    ("handle", handle),
                ],
                None,
            )
            .await
        {
            Err(error) if error == "FEED_STATION_HTTP_404" => continue,
            result => result?,
        };
        let envelope = view.signed_profile.ok_or(PROOF)?;
        if view.federation_id != context.federation_id
            || view.is_local
            || view.federated_handle != handle
            || view.home_station_peer_id != home
            || view.profile != envelope.profile
            || view.signing_key_kid != envelope.signing_key_kid
            || view.home_station_domain != envelope.home_station_domain
            || view.issued_at_unix_ms != envelope.issued_at_unix_ms
            || view.expires_at_unix_ms != envelope.expires_at_unix_ms
        {
            return Err(PROOF.into());
        }
        return Ok(envelope);
    }
    Err(PROOF.into())
}
