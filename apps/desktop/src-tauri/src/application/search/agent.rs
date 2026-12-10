//! Original Agent history read through the existing pinned Station transport.

use std::sync::Arc;

use search_core::model::wire::*;
use search_core::remote::{RemoteContributor, RemoteSearchReader};
use search_core::{SearchContributor, SearchError, SearchExecutionContext, SourceFuture};
use sha2::{Digest, Sha256};

use crate::application::station_runtime::client::{
    StationClientError, StationClientErrorKind, StationRequestScope,
};
use crate::state::AppState;

pub const SOURCE: &str = "station.agent";
pub const BINDING: &str = "agent.station.read";
pub const RESOLVER: &str = "agent.station.open";

pub fn read_scope(actor: &str) -> String {
    format!(
        "{SOURCE}:actor:{}",
        hex::encode(Sha256::digest(actor.as_bytes()))
    )
}

fn transport_error(error: StationClientError) -> SearchError {
    match error.kind {
        StationClientErrorKind::HttpStatus(404) => SearchError::ResourceUnavailable,
        StationClientErrorKind::HttpStatus(409) => SearchError::SourceChanged,
        StationClientErrorKind::HttpStatus(408 | 504) => SearchError::Timeout,
        StationClientErrorKind::HttpStatus(400 | 422) => SearchError::InvalidQuery,
        StationClientErrorKind::HttpStatus(401 | 403)
        | StationClientErrorKind::Cancelled
        | StationClientErrorKind::SessionRevoked
        | StationClientErrorKind::StaleRoute => SearchError::Cancelled,
        _ => SearchError::SourceUnavailable("Agent history read unavailable".into()),
    }
}

struct Reader {
    state: Arc<AppState>,
    scope: StationRequestScope,
    actor: String,
    window: String,
    auth_revision: u64,
}

impl Reader {
    fn read<Req: prost::Message, Resp: prost::Message + Default>(
        &self,
        path: &str,
        input: &Req,
        ctx: &SearchExecutionContext,
    ) -> Result<Resp, SearchError> {
        ctx.check()?;
        if ctx.read_scope != read_scope(&self.actor)
            || self.state.station.client().active_scope().as_ref() != Some(&self.scope)
        {
            return Err(SearchError::Cancelled);
        }
        let token = {
            let _transition = self
                .state
                .identity_transition
                .lock()
                .map_err(|_| SearchError::Cancelled)?;
            let (session, revision) = self
                .state
                .sessions
                .get_with_revision(&self.window)
                .ok_or(SearchError::Cancelled)?;
            if revision != self.auth_revision || session.actor.ptid != self.actor {
                return Err(SearchError::Cancelled);
            }
            zeroize::Zeroizing::new(session.jwt)
        };
        let response = self
            .state
            .station
            .client()
            .request_bounded_proto_read(
                &self.scope,
                path,
                token.as_str(),
                input,
                ctx.deadline,
                &|| ctx.check().map_err(|error| error.to_string()),
            )
            .map_err(|error| ctx.check().err().unwrap_or_else(|| transport_error(error)))?;
        ctx.check()?;
        Ok(response)
    }
}

impl RemoteSearchReader for Reader {
    fn query<'a>(
        &'a self,
        input: &'a QueryIntent,
        ctx: &'a SearchExecutionContext,
    ) -> SourceFuture<'a, SourcePage> {
        Box::pin(async move { self.read("/agent/conversation/search/source/query", input, ctx) })
    }
    fn hydrate<'a>(
        &'a self,
        input: &'a HydrationRequest,
        ctx: &'a SearchExecutionContext,
    ) -> SourceFuture<'a, HydrationReply> {
        Box::pin(async move { self.read("/agent/conversation/search/source/hydrate", input, ctx) })
    }
    fn resolve<'a>(
        &'a self,
        input: &'a ResolveRequest,
        ctx: &'a SearchExecutionContext,
    ) -> SourceFuture<'a, ResolvedResource> {
        Box::pin(async move { self.read("/agent/conversation/search/source/resolve", input, ctx) })
    }
}

pub fn contributor(
    state: Arc<AppState>,
    scope: StationRequestScope,
    actor: String,
    window: String,
    auth_revision: u64,
) -> Arc<dyn SearchContributor> {
    Arc::new(RemoteContributor::new(
        Arc::new(Reader {
            state,
            scope,
            actor,
            window,
            auth_revision,
        }),
        SearchContributorDescriptor {
            source_id: SOURCE.into(),
            owning_module: "agent".into(),
            authority_namespaces: vec!["agent".into()],
            kinds: vec![
                SearchKind::Agent as i32,
                SearchKind::Conversation as i32,
                SearchKind::Message as i32,
            ],
            binding_id: BINDING.into(),
            descriptor_revision: "agent-original-history-v1".into(),
            supports_paging: true,
            max_batch: 100,
            scopes: vec![SearchScope::Station as i32],
        },
        RESOLVER.into(),
    ))
}
