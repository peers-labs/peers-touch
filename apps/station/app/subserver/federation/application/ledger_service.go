package application

import (
	"context"
	"crypto/ed25519"
	"fmt"
	"time"

	"github.com/peers-labs/peers-touch/station/app/internal/identity"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain/policy"
	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"google.golang.org/protobuf/proto"
)

type EventAppendedHook func(ctx context.Context, event *pb.LedgerEvent)

type LedgerService struct {
	federationRepo domain.FederationRepository
	eventRepo      domain.LedgerEventRepository
	eventCommitter domain.LedgerEventCommitter
	membershipRepo domain.MembershipRepository
	stationKeys    domain.StationSigningKeyProvider
	hashSvc        *domain.HashService
	sigSvc         *domain.SignatureService
	verifier       *domain.LedgerVerifier
	policyRegistry *policy.Registry
	onAppended     EventAppendedHook
}

func NewLedgerService(
	federationRepo domain.FederationRepository,
	eventRepo domain.LedgerEventRepository,
	eventCommitter domain.LedgerEventCommitter,
	membershipRepo domain.MembershipRepository,
	stationKeys domain.StationSigningKeyProvider,
	hashSvc *domain.HashService,
	sigSvc *domain.SignatureService,
	policyRegistry *policy.Registry,
) *LedgerService {
	return &LedgerService{
		federationRepo: federationRepo, eventRepo: eventRepo,
		eventCommitter: eventCommitter, membershipRepo: membershipRepo,
		stationKeys: stationKeys, hashSvc: hashSvc, sigSvc: sigSvc,
		verifier: domain.NewLedgerVerifier(hashSvc, sigSvc), policyRegistry: policyRegistry,
	}
}

func (s *LedgerService) SetOnAppended(hook EventAppendedHook) { s.onAppended = hook }

type AppendEventInput struct {
	FederationID         string
	EventType            pb.EventType
	PayloadBytes         []byte
	ActorPTID            string
	ActorFederatedHandle string
	StationPeerID        string
	ActorPrivateKey      ed25519.PrivateKey
}

func (s *LedgerService) AppendEvent(ctx context.Context, input *AppendEventInput) (*pb.LedgerEvent, error) {
	if input == nil {
		return nil, fmt.Errorf("Federation append input is required")
	}
	payloadHash, err := s.hashSvc.ComputeEventPayloadHash(input.EventType, input.PayloadBytes)
	if err != nil {
		return nil, err
	}
	fed, err := s.federationRepo.GetByID(ctx, input.FederationID)
	if err != nil {
		return nil, err
	}
	if fed == nil && input.EventType == pb.EventType_FEDERATION_CREATED {
		// Genesis persistence is owned by the committer's transaction. This
		// transient value is only the single_admin signing context.
		fed = &domain.FederationRecord{
			FederationID: input.FederationID, SequencerStationPeerID: input.StationPeerID,
			PolicyType: "single_admin", Status: "active",
		}
	}
	if fed == nil || fed.Status != "active" {
		return nil, fmt.Errorf("Federation is not active")
	}
	membership, err := s.membershipRepo.GetByStation(ctx, input.FederationID, input.StationPeerID)
	if err != nil {
		return nil, err
	}
	if membership == nil && input.EventType == pb.EventType_FEDERATION_CREATED {
		membership = &domain.MembershipRecord{StationPeerID: input.StationPeerID, Status: "active"}
	}
	if membership == nil {
		return nil, policy.ErrNotActiveMember
	}
	p, ok := s.policyRegistry.Get(policy.Type(fed.PolicyType))
	if !ok {
		return nil, ErrPolicyNotSupported
	}
	if err := p.ValidateAppend(ctx, &federationAdapter{fed}, &membershipAdapter{membership}); err != nil {
		return nil, err
	}
	if s.stationKeys == nil {
		return nil, fmt.Errorf("Station signing key provider is unavailable")
	}
	key, err := s.stationKeys.Current(ctx)
	if err != nil {
		return nil, err
	}
	if key == nil || len(key.PublicKey) != ed25519.PublicKeySize ||
		len(key.PrivateKey) != ed25519.PrivateKeySize {
		return nil, fmt.Errorf("Station signing key is incomplete")
	}
	head, err := s.eventRepo.GetHead(ctx, input.FederationID)
	if err != nil {
		return nil, err
	}
	seq, prev := uint64(0), make([]byte, 32)
	if head != nil {
		seq, prev = head.Seq+1, head.EventHash
	}
	hash, err := s.hashSvc.ComputeEventHash(&pb.EventHashInput{
		FederationId: input.FederationID, Seq: seq, PrevHash: prev,
		EventTypeName: input.EventType.String(), PayloadHash: payloadHash,
	})
	if err != nil {
		return nil, err
	}
	now := time.Now().UnixMilli()
	actorSig, err := s.sigSvc.SignActor(input.ActorPrivateKey, &pb.ActorSignatureInput{
		FederationId: input.FederationID, ActorPtid: input.ActorPTID,
		ActorFederatedHandle: input.ActorFederatedHandle, EventTypeName: input.EventType.String(),
		PayloadHash: payloadHash, TimestampUnixMs: now,
	})
	if err != nil {
		return nil, err
	}
	stationSig, err := s.sigSvc.SignStation(key.PrivateKey, &pb.StationSignatureInput{
		FederationId: input.FederationID, StationPeerId: input.StationPeerID,
		EventTypeName: input.EventType.String(), PayloadHash: payloadHash,
		Seq: seq, PrevHash: prev, EventHash: hash,
	})
	if err != nil {
		return nil, err
	}
	sequencerSig, err := s.sigSvc.SignSequencer(key.PrivateKey, &pb.SequencerSignatureInput{
		FederationId: input.FederationID, Seq: seq, EventHash: hash,
	})
	if err != nil {
		return nil, err
	}
	event := &pb.LedgerEvent{
		EventId: identity.NewLedgerEventID(), FederationId: input.FederationID,
		Seq: seq, PrevHash: prev, EventHash: hash, EventType: input.EventType,
		PayloadBytes: input.PayloadBytes, PayloadHash: payloadHash,
		ActorPtid: input.ActorPTID, ActorFederatedHandle: input.ActorFederatedHandle,
		StationPeerId: input.StationPeerID, SequencerStationPeerId: fed.SequencerStationPeerID,
		ActorSignature: actorSig, StationSignature: stationSig,
		SequencerSignature: sequencerSig, CreatedAtUnixMs: now,
	}
	inserted, err := s.CommitRemoteEvent(ctx, event)
	if err != nil {
		return nil, err
	}
	if inserted && s.onAppended != nil {
		s.onAppended(ctx, event)
	}
	return event, nil
}

// The committer verifies the chain while holding the Federation row lock, then
// derives and persists its projections. Callers cannot supply a second truth.
func (s *LedgerService) CommitRemoteEvent(ctx context.Context, event *pb.LedgerEvent) (bool, error) {
	if s.eventCommitter == nil {
		return false, fmt.Errorf("ledger event committer is unavailable")
	}
	return s.eventCommitter.Commit(ctx, event)
}

func (s *LedgerService) FetchEvents(ctx context.Context, federationID string, fromSeq uint64, limit uint32) ([]*pb.LedgerEvent, error) {
	return s.eventRepo.ListRange(ctx, federationID, fromSeq, limit)
}

func (s *LedgerService) FetchAllEvents(ctx context.Context, federationID string) ([]*pb.LedgerEvent, error) {
	return s.eventRepo.ListAll(ctx, federationID)
}

func (s *LedgerService) HasExactEvent(ctx context.Context, event *pb.LedgerEvent) (bool, error) {
	if event == nil {
		return false, nil
	}
	stored, err := s.eventRepo.GetBySeq(ctx, event.FederationId, event.Seq)
	return stored != nil && proto.Equal(stored, event), err
}

func (s *LedgerService) VerifiedLedger(ctx context.Context, federationID string) (*domain.VerifiedLedger, error) {
	events, err := s.eventRepo.ListAll(ctx, federationID)
	if err != nil {
		return nil, err
	}
	return s.verifier.Verify(federationID, events)
}

func (s *LedgerService) ImportBootstrapEvents(ctx context.Context, federationID string, events []*pb.LedgerEvent) error {
	if err := s.ValidateBootstrapEvents(federationID, events); err != nil {
		return err
	}
	head, err := s.eventRepo.GetHead(ctx, federationID)
	if err != nil {
		return err
	}
	if head != nil && head.Seq >= uint64(len(events)) {
		return fmt.Errorf("Federation bootstrap is behind the existing ledger")
	}
	// Submit the prefix too: exact duplicates are idempotent, conflicting
	// historical envelopes are rejected by the transaction.
	for _, event := range events {
		inserted, err := s.CommitRemoteEvent(ctx, event)
		if err != nil {
			return err
		}
		if inserted && s.onAppended != nil {
			s.onAppended(ctx, event)
		}
	}
	return nil
}

func (s *LedgerService) ValidateBootstrapEvents(federationID string, events []*pb.LedgerEvent) error {
	_, err := s.verifier.Verify(federationID, events)
	return err
}

func (s *LedgerService) ValidateBootstrapEventsFromSequencer(federationID string, expectedKey []byte, events []*pb.LedgerEvent) error {
	ledger, err := s.verifier.Verify(federationID, events)
	if err != nil {
		return err
	}
	return ledger.ValidateSequencer("", expectedKey)
}

func (s *LedgerService) VerifyBootstrap(federationID, expectedPeerID string, expectedKey []byte, events []*pb.LedgerEvent) (*domain.VerifiedLedger, error) {
	ledger, err := s.verifier.Verify(federationID, events)
	if err != nil {
		return nil, err
	}
	if err := ledger.ValidateSequencer(expectedPeerID, expectedKey); err != nil {
		return nil, err
	}
	return ledger, nil
}

func (s *LedgerService) ValidateRemoteEvent(ctx context.Context, event *pb.LedgerEvent) error {
	if event == nil {
		return fmt.Errorf("remote Federation event is required")
	}
	events, err := s.eventRepo.ListAll(ctx, event.FederationId)
	if err != nil {
		return err
	}
	if event.Seq > uint64(len(events)) {
		return domain.ErrSeqDiscontinuity
	}
	_, err = s.verifier.Verify(event.FederationId, append(events[:int(event.Seq)], event))
	return err
}

type membershipAdapter struct{ record *domain.MembershipRecord }

func (a *membershipAdapter) GetStationPeerID() string { return a.record.StationPeerID }
func (a *membershipAdapter) GetRole() string          { return a.record.Role }
func (a *membershipAdapter) GetStatus() string        { return a.record.Status }

type federationAdapter struct{ record *domain.FederationRecord }

func (a *federationAdapter) GetSequencerStationPeerID() string {
	return a.record.SequencerStationPeerID
}
func (a *federationAdapter) GetPolicyType() policy.Type { return policy.Type(a.record.PolicyType) }
