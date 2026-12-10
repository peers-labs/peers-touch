package domain

import (
	"bytes"
	"crypto/ed25519"
	"fmt"
	"math"

	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"github.com/peers-labs/peers-touch/station/frame/core/signedlog"
)

// LedgerAuthority is derived from authenticated ledger history, never from a
// mutable profile or the identity of the peer that transports an event.
type LedgerAuthority struct {
	StationPeerID    string
	StationPublicKey ed25519.PublicKey
	ActorPTID        string
	ActorHandle      string
	ActorPublicKey   ed25519.PublicKey
}

type VerifiedLedger struct {
	Genesis     *pb.FederationCreatedPayload
	State       MaterializedState
	Authority   LedgerAuthority
	HeadSigner  LedgerAuthority
	Memberships map[string]*MembershipRecord
	ActorRoles  map[string]*ActorRoleRecord
}

// Bootstrap pins the current peer's signed identity after verifying the entire
// trust history, so a replica can start after a legitimate handover or rotation.
func (l *VerifiedLedger) ValidateSequencer(peerID string, publicKey []byte) error {
	if len(publicKey) != ed25519.PublicKeySize ||
		!bytes.Equal(publicKey, l.Authority.StationPublicKey) ||
		(peerID != "" && peerID != l.Authority.StationPeerID) ||
		l.HeadSigner.StationPeerID != l.Authority.StationPeerID ||
		!bytes.Equal(l.HeadSigner.StationPublicKey, publicKey) {
		return fmt.Errorf("ledger authority does not match signed Station identity")
	}
	return nil
}

type LedgerVerifier struct {
	hash *HashService
	sig  *SignatureService
}

func NewLedgerVerifier(hash *HashService, sig *SignatureService) *LedgerVerifier {
	return &LedgerVerifier{hash: hash, sig: sig}
}

// Verify returns no projection on failure. Every consumer, including the
// repository transaction, uses this same authenticated state transition.
func (v *LedgerVerifier) Verify(federationID string, events []*pb.LedgerEvent) (*VerifiedLedger, error) {
	if federationID == "" || len(events) == 0 {
		return nil, fmt.Errorf("Federation ledger events are required")
	}
	ledger := &VerifiedLedger{
		State: MaterializedState{
			FederationID: federationID,
			HeadHash:     make([]byte, 32),
			Status:       "active",
		},
		Memberships: make(map[string]*MembershipRecord),
		ActorRoles:  make(map[string]*ActorRoleRecord),
	}
	for index, event := range events {
		if err := v.verifyNext(ledger, event, uint64(index)); err != nil {
			return nil, fmt.Errorf("Federation event %d: %w", index, err)
		}
	}
	return ledger, nil
}

// Append authenticates one event against an already verified, immutable head.
// Failure cannot alter the caller's trust or materialized state.
func (v *LedgerVerifier) Append(ledger *VerifiedLedger, event *pb.LedgerEvent) (*VerifiedLedger, error) {
	next := ledger.clone()
	if err := v.verifyNext(next, event, ledger.State.HeadSeq+1); err != nil {
		return nil, err
	}
	return next, nil
}

// VerifyConflict uses the authority at the disputed sequence, including the
// pinned original genesis identity. Unauthenticated input is never a fork.
func (v *LedgerVerifier) VerifyConflict(federationID string, history []*pb.LedgerEvent, event *pb.LedgerEvent) error {
	if event == nil || event.Seq >= uint64(len(history)) {
		return ErrSeqDiscontinuity
	}
	if event.Seq == 0 {
		original, err := v.Verify(federationID, history[:1])
		if err != nil {
			return err
		}
		candidate, err := v.Verify(federationID, []*pb.LedgerEvent{event})
		if err != nil {
			return err
		}
		if !sameAuthority(original.Authority, candidate.Authority) {
			return fmt.Errorf("conflicting genesis does not match the trusted identity")
		}
		return ErrForkDetected
	}
	prefix, err := v.Verify(federationID, history[:event.Seq])
	if err != nil {
		return err
	}
	if _, err := v.Append(prefix, event); err != nil {
		return err
	}
	return ErrForkDetected
}

func sameAuthority(a, b LedgerAuthority) bool {
	return a.StationPeerID == b.StationPeerID && a.ActorPTID == b.ActorPTID &&
		a.ActorHandle == b.ActorHandle && bytes.Equal(a.StationPublicKey, b.StationPublicKey) &&
		bytes.Equal(a.ActorPublicKey, b.ActorPublicKey)
}

func (l *VerifiedLedger) clone() *VerifiedLedger {
	next := *l
	next.State.ActiveMemberStations = append([]string(nil), l.State.ActiveMemberStations...)
	next.Memberships = make(map[string]*MembershipRecord, len(l.Memberships))
	for key, value := range l.Memberships {
		record := *value
		next.Memberships[key] = &record
	}
	next.ActorRoles = make(map[string]*ActorRoleRecord, len(l.ActorRoles))
	for key, value := range l.ActorRoles {
		record := *value
		next.ActorRoles[key] = &record
	}
	return &next
}

func (v *LedgerVerifier) verifyNext(ledger *VerifiedLedger, event *pb.LedgerEvent, seq uint64) error {
	if event == nil || event.FederationId != ledger.State.FederationID ||
		event.EventId == "" || event.ActorPtid == "" ||
		event.StationPeerId == "" || event.CreatedAtUnixMs <= 0 ||
		len(event.EventHash) != 32 || len(event.PayloadHash) != 32 ||
		len(event.PrevHash) != 32 || event.Seq > math.MaxInt64 {
		return fmt.Errorf("incomplete ledger envelope")
	}
	if event.Seq != seq {
		return ErrSeqDiscontinuity
	}
	if ledger.State.Status != "active" {
		return fmt.Errorf("Federation ledger is archived")
	}
	if _, err := signedlog.Canonical(event); err != nil {
		return err
	}
	payload, err := DecodePayload(event.EventType, event.PayloadBytes)
	if err != nil {
		return err
	}
	authority := ledger.Authority
	if seq == 0 {
		genesis, ok := payload.(*pb.FederationCreatedPayload)
		if !ok || genesis.FederationId != event.FederationId ||
			genesis.PolicyType != "single_admin" ||
			genesis.CreatorActorPtid == "" ||
			genesis.SequencerStationPeerId == "" ||
			genesis.CreatorStationPeerId != genesis.SequencerStationPeerId ||
			genesis.CreatorStationName == "" || genesis.CreatorStationUrl == "" ||
			len(genesis.CreatorStationPublicKey) != ed25519.PublicKeySize ||
			len(genesis.CreatorActorSigningPublicKey) != ed25519.PublicKeySize {
			return fmt.Errorf("invalid Federation genesis trust")
		}
		authority = LedgerAuthority{
			StationPeerID:    genesis.SequencerStationPeerId,
			StationPublicKey: genesis.CreatorStationPublicKey,
			ActorPTID:        genesis.CreatorActorPtid,
			ActorHandle:      genesis.CreatorActorFederatedHandle,
			ActorPublicKey:   genesis.CreatorActorSigningPublicKey,
		}
	} else if event.EventType == pb.EventType_FEDERATION_CREATED {
		return fmt.Errorf("duplicate Federation genesis")
	}
	if event.StationPeerId != authority.StationPeerID ||
		event.SequencerStationPeerId != authority.StationPeerID ||
		event.ActorPtid != authority.ActorPTID ||
		event.ActorFederatedHandle != authority.ActorHandle {
		return fmt.Errorf("ledger signer identity is not the current authority")
	}
	payloadHash, err := v.hash.ComputePayloadHash(payload)
	if err != nil {
		return err
	}
	if !bytes.Equal(payloadHash, event.PayloadHash) {
		return fmt.Errorf("payload hash mismatch")
	}
	valid, err := v.hash.VerifyEventHash(event, payloadHash)
	if err != nil {
		return err
	}
	if !valid {
		return fmt.Errorf("event hash mismatch")
	}
	if err := v.sig.VerifySequencer(authority.StationPublicKey, &pb.SequencerSignatureInput{
		FederationId: event.FederationId, Seq: event.Seq, EventHash: event.EventHash,
	}, event.SequencerSignature); err != nil {
		return err
	}
	if err := v.sig.VerifyStation(authority.StationPublicKey, &pb.StationSignatureInput{
		FederationId: event.FederationId, StationPeerId: event.StationPeerId,
		EventTypeName: event.EventType.String(), PayloadHash: payloadHash,
		Seq: event.Seq, PrevHash: event.PrevHash, EventHash: event.EventHash,
	}, event.StationSignature); err != nil {
		return err
	}
	if err := v.sig.VerifyActor(authority.ActorPublicKey, &pb.ActorSignatureInput{
		FederationId: event.FederationId, ActorPtid: event.ActorPtid,
		ActorFederatedHandle: event.ActorFederatedHandle,
		EventTypeName:        event.EventType.String(), PayloadHash: payloadHash,
		TimestampUnixMs: event.CreatedAtUnixMs,
	}, event.ActorSignature); err != nil {
		return err
	}
	if !bytes.Equal(event.PrevHash, ledger.State.HeadHash) {
		return ErrForkDetected
	}
	if err := ledger.applyPayload(event, payload); err != nil {
		return err
	}
	ledger.State.HeadHash = append([]byte(nil), event.EventHash...)
	ledger.State.HeadSeq = event.Seq
	ledger.HeadSigner = authority
	return nil
}
