use messaging_core::mls::group::{MlsGroupManager, MlsMemberKeyPackage, MlsPreparedReceive};

const CONVERSATION: &str = "membership-churn";

fn manager(actor: &str, device: &str) -> MlsGroupManager {
    let manager = MlsGroupManager::new();
    manager.actor_identity().init(actor, device).unwrap();
    manager
}

fn invitation(manager: &MlsGroupManager, actor: &str, device: &str) -> MlsMemberKeyPackage {
    MlsMemberKeyPackage {
        ptid: actor.into(),
        device_id: device.into(),
        key_package: manager.generate_key_package().unwrap(),
    }
}

fn send(manager: &MlsGroupManager, plaintext: &[u8]) -> Vec<u8> {
    manager
        .encrypt_at_epoch(
            CONVERSATION,
            manager.group_epoch(CONVERSATION).unwrap(),
            plaintext,
        )
        .unwrap()
        .ciphertext
}

#[test]
fn membership_churn_removed_device_is_excluded_and_offline_sibling_recovers_epochs() {
    let alice = manager("ptid:alice", "a");
    let bob = manager("ptid:bob", "b");
    let bob_sibling = manager("ptid:bob", "b2");
    let genesis = alice
        .create_group(
            CONVERSATION,
            &[
                invitation(&bob, "ptid:bob", "b"),
                invitation(&bob_sibling, "ptid:bob", "b2"),
            ],
        )
        .unwrap();
    alice
        .accept_pending_transition(CONVERSATION, &genesis.transition_id)
        .unwrap();
    bob.join_group(CONVERSATION, &genesis.welcome_bytes)
        .unwrap();
    bob_sibling
        .join_group(CONVERSATION, &genesis.welcome_bytes)
        .unwrap();
    let saved_identity = bob_sibling
        .actor_identity()
        .export("ptid:bob", "b2")
        .unwrap();
    let saved_group = bob_sibling.export_session_state(CONVERSATION).unwrap();
    drop(bob_sibling); // The retained device is genuinely absent during churn.

    let charlie = manager("ptid:charlie", "c");
    let add = alice
        .add_member(CONVERSATION, &invitation(&charlie, "ptid:charlie", "c"))
        .unwrap();
    alice
        .accept_pending_transition(CONVERSATION, &add.transition_id)
        .unwrap();
    bob.process_commit(CONVERSATION, &add.commit_bytes).unwrap();
    charlie
        .join_group(CONVERSATION, &add.welcome_bytes)
        .unwrap();
    let removal = alice.remove_device(CONVERSATION, "ptid:bob", "b").unwrap();
    alice
        .accept_pending_transition(CONVERSATION, &removal.transition_id)
        .unwrap();
    charlie
        .process_commit(CONVERSATION, &removal.commit_bytes)
        .unwrap();
    bob.process_commit(CONVERSATION, &removal.commit_bytes)
        .unwrap();
    let new_message = send(&alice, b"after removal");
    assert!(bob.decrypt(CONVERSATION, &new_message).is_err());
    assert!(bob
        .encrypt_at_epoch(CONVERSATION, 3, b"removed sender")
        .is_err());
    assert_eq!(
        charlie.decrypt(CONVERSATION, &new_message).unwrap(),
        b"after removal"
    );

    let restored = MlsGroupManager::new();
    restored
        .actor_identity()
        .import("ptid:bob", "b2", &saved_identity)
        .unwrap();
    restored
        .import_session_state(CONVERSATION, &saved_group)
        .unwrap();
    assert!(restored.decrypt(CONVERSATION, &new_message).is_err());
    assert!(restored
        .process_commit(CONVERSATION, &removal.commit_bytes)
        .is_err());
    assert_eq!(restored.group_epoch(CONVERSATION).unwrap(), 1);
    restored
        .process_commit(CONVERSATION, &add.commit_bytes)
        .unwrap();
    assert!(restored
        .process_commit(CONVERSATION, &add.commit_bytes)
        .is_err());
    restored
        .process_commit(CONVERSATION, &removal.commit_bytes)
        .unwrap();
    assert_eq!(restored.group_epoch(CONVERSATION).unwrap(), 3);
    assert_eq!(
        restored.decrypt(CONVERSATION, &new_message).unwrap(),
        b"after removal"
    );
    let reply = send(&restored, b"retained sibling");
    assert_eq!(
        alice.decrypt(CONVERSATION, &reply).unwrap(),
        b"retained sibling"
    );
    assert!(bob.decrypt(CONVERSATION, &reply).is_err());
}

#[test]
fn membership_churn_failed_decrypt_restore_and_pool_install_keep_live_session() {
    let alice = manager("ptid:alice", "a");
    let bob = manager("ptid:bob", "b");
    let genesis = alice
        .create_group(CONVERSATION, &[invitation(&bob, "ptid:bob", "b")])
        .unwrap();
    alice
        .accept_pending_transition(CONVERSATION, &genesis.transition_id)
        .unwrap();
    bob.join_group(CONVERSATION, &genesis.welcome_bytes)
        .unwrap();
    let authentic = send(&alice, b"survives tamper");
    let mut corrupt = authentic.clone();
    let last = corrupt.len() - 1;
    corrupt[last] ^= 1;
    assert!(bob.decrypt(CONVERSATION, &corrupt).is_err());
    assert_eq!(
        bob.decrypt(CONVERSATION, &authentic).unwrap(),
        b"survives tamper"
    );
    assert!(bob.decrypt(CONVERSATION, &authentic).is_err());
    assert!(bob.import_session_state(CONVERSATION, b"corrupt").is_err());
    assert!(bob
        .import_session_state(
            CONVERSATION,
            &alice.export_session_state(CONVERSATION).unwrap()
        )
        .is_err());

    let charlie = manager("ptid:charlie", "c");
    let add = alice
        .add_member(CONVERSATION, &invitation(&charlie, "ptid:charlie", "c"))
        .unwrap();
    alice
        .accept_pending_transition(CONVERSATION, &add.transition_id)
        .unwrap();
    let prepared = bob
        .prepare_received_commit(
            CONVERSATION,
            &add.commit_bytes,
            &[messaging_core::proto::chat::MembershipTransitionChange {
                action: messaging_core::proto::chat::MembershipTransitionAction::Add as i32,
                ptid: "ptid:charlie".into(),
                device_id: "c".into(),
                ..Default::default()
            }],
        )
        .unwrap();
    assert!(bob
        .install_received_state(
            CONVERSATION,
            &MlsPreparedReceive {
                session_state: prepared.session_state,
                provider_pool_state: Some(b"corrupt".to_vec()),
            }
        )
        .is_err());
    assert_eq!(bob.group_epoch(CONVERSATION).unwrap(), 1);
    bob.process_commit(CONVERSATION, &add.commit_bytes).unwrap();
    assert_eq!(
        bob.decrypt(CONVERSATION, &send(&alice, b"still usable"))
            .unwrap(),
        b"still usable"
    );
}
