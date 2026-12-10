//! Public Direct history establishes a fresh device's activation checkpoint.
//! It never recreates historical endpoint payloads, receipts or lane cursors.

use crate::codec::verification::{verify_authority_event, verify_direct_genesis_event};
use crate::contracts::{ConversationAuthorityMemberProjection, ConversationProjection};
use crate::proto::chat::{
    ConversationEvent, ConversationKind, DeviceEventDelivery, DeviceInboxPayloadType,
    DurableDeviceInboxItem, ListConversationEventsResponse, MemberRole,
    PrepareConversationCommandResponse, PreparedEndpointPayloadKind,
};
use prost::Message;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirectAuthorityCheckpointTarget {
    pub conversation_id: String,
    pub conversation_kind: i32,
    pub event_sequence: i64,
    pub event_hash: Vec<u8>,
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub authority_station_peer_id: String,
}

impl From<&PrepareConversationCommandResponse> for DirectAuthorityCheckpointTarget {
    fn from(plan: &PrepareConversationCommandResponse) -> Self {
        Self {
            conversation_id: plan.conversation_id.clone(),
            conversation_kind: plan.conversation_kind,
            event_sequence: plan.authority_sequence,
            event_hash: plan.authority_hash.clone(),
            membership_epoch: plan.membership_epoch,
            mls_epoch: plan.mls_epoch,
            authority_station_peer_id: plan.authority_station_peer_id.clone(),
        }
    }
}

pub fn direct_authority_checkpoint_projection(
    events: &[ConversationEvent],
    target: &DirectAuthorityCheckpointTarget,
    local_ptid: &str,
    observed_at_unix_ms: i64,
) -> Result<ConversationProjection, String> {
    let genesis = events
        .first()
        .ok_or_else(|| "messaging Direct authority checkpoint has no events".to_string())?;
    let created = verify_direct_genesis_event(genesis, local_ptid)?;
    let snapshot = created
        .post_state
        .as_ref()
        .ok_or_else(|| "messaging Direct genesis authority snapshot is missing".to_string())?;
    let mut previous_hash = Vec::new();
    for (index, event) in events.iter().enumerate() {
        verify_authority_event(event)?;
        let expected_sequence = i64::try_from(index + 1)
            .map_err(|_| "messaging Direct authority checkpoint is too large".to_string())?;
        if event.conversation_id != genesis.conversation_id
            || event.authority_station_peer_id != genesis.authority_station_peer_id
            || event.sequence != expected_sequence
            || event.previous_hash != previous_hash
        {
            return Err(
                "messaging Direct authority checkpoint chain is not contiguous".to_string(),
            );
        }
        previous_hash = event.event_hash.clone();
    }
    let head = events
        .last()
        .ok_or_else(|| "messaging Direct authority checkpoint has no head".to_string())?;
    if target.conversation_id != genesis.conversation_id
        || target.conversation_kind != ConversationKind::Direct as i32
        || target.event_sequence != head.sequence
        || target.event_hash != head.event_hash
        || target.membership_epoch != head.membership_epoch
        || target.mls_epoch != head.mls_epoch
        || target.authority_station_peer_id != head.authority_station_peer_id
        || observed_at_unix_ms <= 0
    {
        return Err("messaging Direct authority checkpoint does not match target head".to_string());
    }
    Ok(ConversationProjection {
        conversation_id: genesis.conversation_id.clone(),
        authority_station_id: genesis.authority_station_peer_id.clone(),
        federation_id: snapshot.federation_id.clone(),
        kind: snapshot.kind,
        name: snapshot.name.clone(),
        description: snapshot.description.clone(),
        avatar_object_id: snapshot.avatar_object_id.clone(),
        owner_ptid: snapshot.owner_ptid.clone(),
        members: snapshot
            .active_members
            .iter()
            .map(|member| ConversationAuthorityMemberProjection {
                ptid: member.ptid.clone(),
                role: MemberRole::Member as i32,
                home_station_peer_id: member.home_station_peer_id.clone(),
                muted: member.muted,
                muted_until_unix_ms: member.muted_until.as_ref().map(|value| {
                    value
                        .seconds
                        .saturating_mul(1_000)
                        .saturating_add(i64::from(value.nanos) / 1_000_000)
                }),
            })
            .collect(),
        membership_epoch: snapshot.membership_epoch,
        mls_epoch: snapshot.mls_epoch,
        active: true,
        updated_at_unix_ms: observed_at_unix_ms,
    })
}

pub fn fetch_direct_authority_events(
    target: &DirectAuthorityCheckpointTarget,
    mut fetch_page: impl FnMut(i64, i32) -> Result<ListConversationEventsResponse, String>,
) -> Result<Vec<ConversationEvent>, String> {
    if target.conversation_id.trim().is_empty()
        || target.conversation_kind != ConversationKind::Direct as i32
        || target.event_sequence <= 0
        || target.event_hash.len() != 32
        || target.authority_station_peer_id.trim().is_empty()
    {
        return Err("messaging Direct authority checkpoint target is invalid".to_string());
    }
    const PAGE_LIMIT: i64 = 100;
    const MAX_PAGES: usize = 1_000;
    let mut events = Vec::new();
    let mut after_sequence = 0;
    for _ in 0..MAX_PAGES {
        if after_sequence >= target.event_sequence {
            break;
        }
        let limit = i32::try_from((target.event_sequence - after_sequence).min(PAGE_LIMIT))
            .map_err(|_| "messaging Direct authority checkpoint page is invalid".to_string())?;
        let response = fetch_page(after_sequence, limit)?;
        let next_sequence = response
            .events
            .last()
            .map(|event| event.sequence)
            .ok_or_else(|| {
                "messaging Direct authority checkpoint event log is incomplete".to_string()
            })?;
        if next_sequence <= after_sequence
            || next_sequence > target.event_sequence
            || response.events.len() > limit as usize
        {
            return Err(
                "messaging Direct authority checkpoint event page is out of range".to_string(),
            );
        }
        after_sequence = next_sequence;
        events.extend(response.events);
    }
    if after_sequence != target.event_sequence {
        return Err("messaging Direct authority checkpoint exceeded replay bound".to_string());
    }
    Ok(events)
}

pub fn pending_direct_receiver_checkpoint(
    item: &DurableDeviceInboxItem,
    endpoint: &crate::contracts::CryptoEndpoint,
    read_head: impl FnOnce(&str) -> Result<(i64, Vec<u8>), String>,
) -> Result<Option<DirectAuthorityCheckpointTarget>, String> {
    if DeviceInboxPayloadType::try_from(item.payload_type).ok()
        != Some(DeviceInboxPayloadType::ConversationEvent)
    {
        return Ok(None);
    }
    let Ok(delivery) = DeviceEventDelivery::decode(item.opaque_payload.as_slice()) else {
        return Ok(None);
    };
    if PreparedEndpointPayloadKind::try_from(delivery.payload_kind).ok()
        != Some(PreparedEndpointPayloadKind::DirectCiphertext)
    {
        return Ok(None);
    }
    let delivery = crate::codec::verification::verify_device_event_delivery(
        item,
        &endpoint.ptid,
        &endpoint.device_id,
    )?;
    let event = delivery
        .event
        .as_ref()
        .ok_or_else(|| "messaging Direct delivery has no authority event".to_string())?;
    if event.sequence <= 1 {
        return Ok(None);
    }
    if event.previous_hash.len() != 32 {
        return Err(
            "messaging fresh Direct receiver event has invalid previous authority hash".into(),
        );
    }
    let (sequence, hash) = read_head(&event.conversation_id)?;
    if sequence != 0 || !hash.is_empty() {
        return Ok(None);
    }
    Ok(Some(DirectAuthorityCheckpointTarget {
        conversation_id: event.conversation_id.clone(),
        conversation_kind: ConversationKind::Direct as i32,
        event_sequence: event.sequence - 1,
        event_hash: event.previous_hash.clone(),
        membership_epoch: event.membership_epoch,
        mls_epoch: event.mls_epoch,
        authority_station_peer_id: event.authority_station_peer_id.clone(),
    }))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::proto::chat::{
        conversation_event, ConversationAuthorityEndpoint, ConversationAuthorityMember,
        ConversationAuthoritySnapshot, ConversationCreatedFact, CryptoEndpoint,
    };
    use prost::Message;
    use sha2::{Digest, Sha256};

    pub(crate) fn genesis() -> ConversationEvent {
        let endpoints = ["alice", "bob"].map(|name| CryptoEndpoint {
            ptid: format!("ptid:{name}"),
            device_id: format!("{name}-device"),
        });
        let members = endpoints
            .iter()
            .map(|endpoint| ConversationAuthorityMember {
                ptid: endpoint.ptid.clone(),
                role: "member".into(),
                home_station_peer_id: "station-local".into(),
                muted: false,
                muted_until: None,
            })
            .collect::<Vec<_>>();
        let mut event = ConversationEvent {
            event_id: "created:direct-1".into(),
            conversation_id: "direct-1".into(),
            sequence: 1,
            command_id: "create:direct-1".into(),
            actor: Some(endpoints[0].clone()),
            committed_at: Some(prost_types::Timestamp {
                seconds: 1,
                nanos: 0,
            }),
            delivery_commitments: vec![vec![1; 32], vec![2; 32]],
            membership_epoch: 1,
            mls_epoch: 0,
            authority_station_peer_id: "station-local".into(),
            payload: Some(conversation_event::Payload::ConversationCreated(
                ConversationCreatedFact {
                    kind: ConversationKind::Direct as i32,
                    owner_ptid: "ptid:alice".into(),
                    members: members.clone(),
                    post_state: Some(ConversationAuthoritySnapshot {
                        kind: ConversationKind::Direct as i32,
                        owner_ptid: "ptid:alice".into(),
                        active_members: members,
                        active_endpoints: endpoints.to_vec(),
                        membership_epoch: 1,
                        mls_epoch: 0,
                        authority_epoch: 1,
                        active_endpoint_routes: endpoints
                            .into_iter()
                            .map(|endpoint| ConversationAuthorityEndpoint {
                                endpoint: Some(endpoint),
                                home_station_peer_id: "station-local".into(),
                            })
                            .collect(),
                        federation_id: "federation-1".into(),
                        ..Default::default()
                    }),
                    ..Default::default()
                },
            )),
            ..Default::default()
        };
        event.event_hash = Sha256::digest(event.encode_to_vec()).to_vec();
        event
    }

    pub(crate) fn target(event: &ConversationEvent) -> DirectAuthorityCheckpointTarget {
        DirectAuthorityCheckpointTarget {
            conversation_id: event.conversation_id.clone(),
            conversation_kind: ConversationKind::Direct as i32,
            event_sequence: event.sequence,
            event_hash: event.event_hash.clone(),
            membership_epoch: event.membership_epoch,
            mls_epoch: event.mls_epoch,
            authority_station_peer_id: event.authority_station_peer_id.clone(),
        }
    }

    #[test]
    fn checkpoint_requires_genesis_actor_hash_chain_and_exact_target() {
        let genesis = genesis();
        let mut next = genesis.clone();
        next.event_id = "retract:direct-1".into();
        next.command_id = "retract-command".into();
        next.sequence = 2;
        next.previous_hash = genesis.event_hash.clone();
        next.event_hash.clear();
        next.payload = Some(conversation_event::Payload::MessageRetracted(
            Default::default(),
        ));
        next.event_hash = Sha256::digest(next.encode_to_vec()).to_vec();
        let target = target(&next);
        let events = [genesis.clone(), next.clone()];
        let projection =
            direct_authority_checkpoint_projection(&events, &target, "ptid:bob", 100).unwrap();
        assert_eq!(projection.members.len(), 2);
        assert!(
            direct_authority_checkpoint_projection(&events, &target, "ptid:carol", 100).is_err()
        );
        let mut wrong = target.clone();
        wrong.event_hash[0] ^= 1;
        assert!(direct_authority_checkpoint_projection(&events, &wrong, "ptid:bob", 100).is_err());
        assert!(
            direct_authority_checkpoint_projection(&[next.clone()], &target, "ptid:bob", 100)
                .is_err()
        );
        next.previous_hash[0] ^= 1;
        next.event_hash.clear();
        next.event_hash = Sha256::digest(next.encode_to_vec()).to_vec();
        assert!(direct_authority_checkpoint_projection(
            &[genesis, next.clone()],
            &self::target(&next),
            "ptid:bob",
            100,
        )
        .unwrap_err()
        .contains("not contiguous"));
    }

    #[test]
    fn public_replay_rejects_empty_stalled_and_oversized_pages() {
        let event = genesis();
        let mut target = target(&event);
        let events = fetch_direct_authority_events(&target, |after, limit| {
            assert_eq!((after, limit), (0, 1));
            Ok(ListConversationEventsResponse {
                events: vec![event.clone()],
            })
        })
        .unwrap();
        assert_eq!(events.len(), 1);
        assert!(fetch_direct_authority_events(&target, |_, _| {
            Ok(ListConversationEventsResponse::default())
        })
        .is_err());
        assert!(fetch_direct_authority_events(&target, |_, _| {
            Ok(ListConversationEventsResponse {
                events: vec![event.clone(), event.clone()],
            })
        })
        .is_err());
        target.event_sequence = 2;
        assert!(fetch_direct_authority_events(&target, |_, _| {
            Ok(ListConversationEventsResponse {
                events: vec![event.clone()],
            })
        })
        .unwrap_err()
        .contains("out of range"));
    }
}
