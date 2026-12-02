package conversation

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"testing"

	conversationdomain "github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain/aggregate"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain/entity"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain/valueobject"
	chatmodel "github.com/peers-labs/peers-touch/station/frame/touch/model/chat"
)

func TestRecoveryHistoryRequiresCurrentAuthorityMembershipAtIssuer(t *testing.T) {
	snapshot := aggregate.Snapshot{
		AuthorityStation: "authority",
		AuthorityEpoch:   2,
		Scope:            valueobject.MustFederationScope("federation-1"),
		Members: []entity.Member{
			{Actor: "ptid:alice", HomeStation: "home", Status: valueobject.MemberStatusActive},
			{Actor: "ptid:bob", HomeStation: "home", Status: valueobject.MemberStatusRemoved},
			{Actor: "ptid:carol", HomeStation: "another-home", Status: valueobject.MemberStatusActive},
		},
	}
	if err := requireRecoveryHistoryMembership(snapshot, "authority", "ptid:alice", "home", "federation-1", 2); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name       string
		local      valueobject.StationID
		actor      valueobject.PTID
		federation valueobject.FederationID
		epoch      valueobject.AuthorityEpoch
	}{
		{"removed member", "authority", "ptid:bob", "federation-1", 2},
		{"other member's issuer", "authority", "ptid:carol", "federation-1", 2},
		{"non-member", "authority", "ptid:eve", "federation-1", 2},
		{"follower impersonates authority", "home", "ptid:alice", "federation-1", 2},
		{"other federation", "authority", "ptid:alice", "federation-2", 2},
		{"stale authority epoch", "authority", "ptid:alice", "federation-1", 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := requireRecoveryHistoryMembership(snapshot, test.local, test.actor, "home", test.federation, test.epoch)
			if !conversationdomain.IsCode(err, conversationdomain.ErrorCodeUnauthorized) {
				t.Fatalf("want unauthorized, got %v", err)
			}
		})
	}
}

func TestRecoveryHistoryAuthoritySignatureBindsNonceAndHead(t *testing.T) {
	request := &chatmodel.SyncAuthorityConversationEventsRequest{
		FederationId: "federation-1", ConversationId: "conversation-1", AuthorityEpoch: 2,
		ForActorRecovery: true, RecoveryNonce: bytes.Repeat([]byte{1}, sha256.Size),
	}
	response := &chatmodel.SyncAuthorityConversationEventsResponse{
		RecoveryHead:         &chatmodel.ConversationPublicHead{GroupSeq: 9, EventHash: bytes.Repeat([]byte{2}, sha256.Size)},
		RecoverySigningKeyId: "authority-key",
	}
	transcript := func() []byte {
		value, err := recoveryHistorySigningBytes(request, response)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	key := ed25519.NewKeyFromSeed(bytes.Repeat([]byte{3}, ed25519.SeedSize))
	publicKey := key.Public().(ed25519.PublicKey)
	response.RecoverySignature = ed25519.Sign(key, transcript())
	if !ed25519.Verify(publicKey, transcript(), response.GetRecoverySignature()) {
		t.Fatal("valid recovery authority signature did not verify")
	}
	request.RecoveryNonce[0]++
	if ed25519.Verify(publicKey, transcript(), response.GetRecoverySignature()) {
		t.Fatal("prior response verified for a new request")
	}
	request.RecoveryNonce[0]--
	response.RecoveryHead.GroupSeq--
	if ed25519.Verify(publicKey, transcript(), response.GetRecoverySignature()) {
		t.Fatal("altered redaction bound verified")
	}
}
