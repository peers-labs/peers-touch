package application

import (
	"context"
	"crypto/ed25519"
	"fmt"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/internal/identity"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"github.com/peers-labs/peers-touch/station/frame/core/signedlog"
)

type FederationService struct {
	federationRepo domain.FederationRepository
	membershipRepo domain.MembershipRepository
	localActorRepo domain.LocalActorRepository
	ledgerSvc      *LedgerService
	actorKeySvc    *domain.ActorKeyService
	stationKeys    domain.StationSigningKeyProvider
	replaySvc      *domain.ReplayService
}

func NewFederationService(
	federationRepo domain.FederationRepository,
	membershipRepo domain.MembershipRepository,
	localActorRepo domain.LocalActorRepository,
	ledgerSvc *LedgerService,
	actorKeySvc *domain.ActorKeyService,
	stationKeys domain.StationSigningKeyProvider,
	replaySvc *domain.ReplayService,
) *FederationService {
	return &FederationService{
		federationRepo: federationRepo,
		membershipRepo: membershipRepo,
		localActorRepo: localActorRepo,
		ledgerSvc:      ledgerSvc,
		actorKeySvc:    actorKeySvc,
		stationKeys:    stationKeys,
		replaySvc:      replaySvc,
	}
}

type CreateFederationInput struct {
	Name                 string
	Description          string
	PolicyType           string
	ActorPTID            string
	ActorFederatedHandle string
	StationPeerID        string
	StationName          string
	StationURL           string
}

// DefaultFederationName is the station-local social domain materialized
// automatically so a single Station is usable for local social actions
// (friend requests, local catalog) without manual federation setup.
const DefaultFederationName = "Peers"

const defaultFederationDescription = "Default single-Station federation"

const defaultFederationPolicyType = "single_admin"

type EnsureDefaultFederationInput struct {
	StationPeerID string
	StationName   string
	StationURL    string
	// FounderActorPTID becomes the federation owner when the default has to
	// be created. Resolve it from the Station initial-owner assignment.
	FounderActorPTID string
}

// EnsureDefaultFederation returns the Station's active local social federation,
// materializing one on first use. It is idempotent: an existing active
// federation for the Station is returned unchanged and no second federation is
// created. Callers serialize concurrent first-use attempts.
func (s *FederationService) EnsureDefaultFederation(
	ctx context.Context,
	input *EnsureDefaultFederationInput,
) (*domain.FederationRecord, bool, error) {
	if input == nil || strings.TrimSpace(input.StationPeerID) == "" {
		return nil, false, fmt.Errorf("station peer id is required")
	}
	if strings.TrimSpace(input.FounderActorPTID) == "" {
		return nil, false, fmt.Errorf("founder actor ptid is required")
	}

	existing, err := s.federationRepo.ListByStation(ctx, input.StationPeerID)
	if err != nil {
		return nil, false, fmt.Errorf("list station federations: %w", err)
	}
	for _, federation := range existing {
		if federation != nil && federation.Status == "active" {
			return federation, false, nil
		}
	}

	created, err := s.CreateFederation(ctx, &CreateFederationInput{
		Name:                 DefaultFederationName,
		Description:          defaultFederationDescription,
		PolicyType:           defaultFederationPolicyType,
		ActorPTID:            input.FounderActorPTID,
		ActorFederatedHandle: input.FounderActorPTID,
		StationPeerID:        input.StationPeerID,
		StationName:          input.StationName,
		StationURL:           input.StationURL,
	})
	if err != nil {
		return nil, false, err
	}
	return created, true, nil
}

func (s *FederationService) CreateFederation(ctx context.Context, input *CreateFederationInput) (*domain.FederationRecord, error) {
	if input == nil || input.ActorPTID == "" || input.StationPeerID == "" ||
		input.StationName == "" || input.StationURL == "" || input.PolicyType != "single_admin" {
		return nil, fmt.Errorf("Federation creation input is incomplete or unsupported")
	}
	federationID := identity.NewFederationID()

	actorPub, actorPriv, err := s.actorKeySvc.GenerateKeyPair(ctx, input.ActorPTID)
	if err != nil {
		existingPub, keyErr := s.actorKeySvc.GetPublicKey(ctx, input.ActorPTID)
		if keyErr != nil {
			return nil, err
		}
		actorPub = existingPub
		actorPriv, err = s.actorKeySvc.GetPrivateKey(ctx, input.ActorPTID)
		if err != nil {
			return nil, err
		}
	}
	if s.stationKeys == nil {
		return nil, fmt.Errorf("Station signing key provider is unavailable")
	}
	stationKey, err := s.stationKeys.Current(ctx)
	if err != nil {
		return nil, fmt.Errorf("load Station signing key: %w", err)
	}
	if stationKey == nil ||
		len(stationKey.PublicKey) != ed25519.PublicKeySize ||
		len(stationKey.PrivateKey) != ed25519.PrivateKeySize {
		return nil, fmt.Errorf("Station signing key is incomplete")
	}

	payload := &pb.FederationCreatedPayload{
		FederationId:                 federationID,
		Name:                         input.Name,
		Description:                  input.Description,
		PolicyType:                   input.PolicyType,
		SequencerStationPeerId:       input.StationPeerID,
		CreatorActorPtid:             input.ActorPTID,
		CreatorActorFederatedHandle:  input.ActorFederatedHandle,
		CreatorStationPeerId:         input.StationPeerID,
		CreatorStationPublicKey:      stationKey.PublicKey,
		CreatorStationName:           input.StationName,
		CreatorStationUrl:            input.StationURL,
		CreatorActorSigningPublicKey: actorPub,
	}

	payloadBytes, err := signedlog.Canonical(payload)
	if err != nil {
		return nil, err
	}

	_, err = s.ledgerSvc.AppendEvent(ctx, &AppendEventInput{
		FederationID:         federationID,
		EventType:            pb.EventType_FEDERATION_CREATED,
		PayloadBytes:         payloadBytes,
		ActorPTID:            input.ActorPTID,
		ActorFederatedHandle: input.ActorFederatedHandle,
		StationPeerID:        input.StationPeerID,
		ActorPrivateKey:      actorPriv,
	})
	if err != nil {
		return nil, err
	}

	if err := s.localActorRepo.Register(ctx, federationID, input.ActorPTID, input.StationPeerID); err != nil {
		return nil, err
	}
	updated, err := s.federationRepo.GetByID(ctx, federationID)
	if err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *FederationService) Replay(ctx context.Context, federationID string) (*domain.MaterializedState, error) {
	return s.replaySvc.ReplayFromGenesis(ctx, federationID)
}

func (s *FederationService) GetFederation(ctx context.Context, federationID string) (*domain.FederationRecord, error) {
	return s.federationRepo.GetByID(ctx, federationID)
}

type HandoverSequencerInput struct {
	FederationID         string
	CurrentStationPeerID string
	Successor            domain.LedgerAuthority
	Reason               string
}

// HandoverSequencer commits a current-authority-signed trust transfer. The
// successor supplies public identities only; no private key crosses Stations.
func (s *FederationService) HandoverSequencer(ctx context.Context, input *HandoverSequencerInput) (*pb.LedgerEvent, error) {
	if input == nil {
		return nil, fmt.Errorf("Sequencer handover input is required")
	}
	ledger, err := s.ledgerSvc.VerifiedLedger(ctx, input.FederationID)
	if err != nil {
		return nil, err
	}
	if input.CurrentStationPeerID != ledger.Authority.StationPeerID {
		return nil, fmt.Errorf("only the current Sequencer can hand over")
	}
	privateKey, err := s.actorKeySvc.GetPrivateKey(ctx, ledger.Authority.ActorPTID)
	if err != nil {
		return nil, err
	}
	payload, err := signedlog.Canonical(&pb.SequencerChangedPayload{
		OldSequencerStationPeerId:       ledger.Authority.StationPeerID,
		NewSequencerStationPeerId:       input.Successor.StationPeerID,
		Reason:                          input.Reason,
		InitiatedByActorPtid:            ledger.Authority.ActorPTID,
		InitiatedByActorFederatedHandle: ledger.Authority.ActorHandle,
		NewSequencerStationPublicKey:    input.Successor.StationPublicKey,
		NewActorPtid:                    input.Successor.ActorPTID,
		NewActorFederatedHandle:         input.Successor.ActorHandle,
		NewActorSigningPublicKey:        input.Successor.ActorPublicKey,
	})
	if err != nil {
		return nil, err
	}
	return s.ledgerSvc.AppendEvent(ctx, &AppendEventInput{
		FederationID: input.FederationID, EventType: pb.EventType_SEQUENCER_CHANGED,
		PayloadBytes: payload, ActorPTID: ledger.Authority.ActorPTID,
		ActorFederatedHandle: ledger.Authority.ActorHandle,
		StationPeerID:        ledger.Authority.StationPeerID, ActorPrivateKey: privateKey,
	})
}

type BootstrapFederationReplicaInput struct {
	FederationID                      string
	LocalActorPTID                    string
	LocalStationPeerID                string
	ExpectedSequencerStationPeerID    string
	ExpectedSequencerStationPublicKey []byte
	Events                            []*pb.LedgerEvent
}

func (s *FederationService) BootstrapReplica(
	ctx context.Context,
	input *BootstrapFederationReplicaInput,
) error {
	if input == nil ||
		input.FederationID == "" ||
		input.LocalActorPTID == "" ||
		input.LocalStationPeerID == "" ||
		input.ExpectedSequencerStationPeerID == "" ||
		len(input.ExpectedSequencerStationPublicKey) !=
			ed25519.PublicKeySize ||
		len(input.Events) == 0 {
		return fmt.Errorf("federation bootstrap input is incomplete")
	}
	ledger, err := s.ledgerSvc.VerifyBootstrap(
		input.FederationID, input.ExpectedSequencerStationPeerID,
		input.ExpectedSequencerStationPublicKey, input.Events,
	)
	if err != nil {
		return err
	}
	localMembership := ledger.Memberships[input.LocalStationPeerID]
	if localMembership == nil || localMembership.Status != "active" || ledger.State.Status != "active" {
		return fmt.Errorf("local Station is not approved by the bootstrap ledger")
	}

	if err := s.ledgerSvc.ImportBootstrapEvents(
		ctx,
		input.FederationID,
		input.Events,
	); err != nil {
		return err
	}
	return s.localActorRepo.Register(ctx, input.FederationID, input.LocalActorPTID, input.LocalStationPeerID)
}

type ApproveJoinInput struct {
	FederationID                 string
	JoiningStationPeerID         string
	JoiningStationName           string
	JoiningStationURL            string
	ApproverActorPTID            string
	ApproverActorFederatedHandle string
	ApproverStationPeerID        string
	ActorPrivateKey              ed25519.PrivateKey
}

func (s *FederationService) ApproveJoinAsSequencer(
	ctx context.Context,
	federationID string,
	joiningStationPeerID string,
	joiningStationName string,
	joiningStationURL string,
) (*domain.MembershipRecord, error) {
	federation, err := s.federationRepo.GetByID(ctx, federationID)
	if err != nil {
		return nil, err
	}
	if federation == nil {
		return nil, fmt.Errorf("federation not found")
	}
	ledger, err := s.ledgerSvc.VerifiedLedger(ctx, federationID)
	if err != nil {
		return nil, err
	}
	actorPTID := ledger.Authority.ActorPTID
	privateKey, err := s.actorKeySvc.GetPrivateKey(ctx, actorPTID)
	if err != nil {
		return nil, err
	}
	return s.ApproveJoin(ctx, &ApproveJoinInput{
		FederationID:                 federationID,
		JoiningStationPeerID:         joiningStationPeerID,
		JoiningStationName:           joiningStationName,
		JoiningStationURL:            joiningStationURL,
		ApproverActorPTID:            actorPTID,
		ApproverActorFederatedHandle: ledger.Authority.ActorHandle,
		ApproverStationPeerID:        federation.SequencerStationPeerID,
		ActorPrivateKey:              privateKey,
	})
}

func (s *FederationService) ApproveJoin(ctx context.Context, input *ApproveJoinInput) (*domain.MembershipRecord, error) {
	payload := &pb.StationJoinApprovedPayload{
		ApprovedStationPeerId:          input.JoiningStationPeerID,
		ApprovedByActorPtid:            input.ApproverActorPTID,
		ApprovedByActorFederatedHandle: input.ApproverActorFederatedHandle,
		Role:                           "member_station",
		ApprovedStationUrl:             input.JoiningStationURL,
		ApprovedStationName:            input.JoiningStationName,
	}
	payloadBytes, err := signedlog.Canonical(payload)
	if err != nil {
		return nil, err
	}

	membership := &domain.MembershipRecord{
		FederationID:  input.FederationID,
		StationPeerID: input.JoiningStationPeerID,
		StationName:   input.JoiningStationName,
		StationURL:    input.JoiningStationURL,
		Role:          "member_station",
		Status:        "active",
	}
	event, err := s.ledgerSvc.AppendEvent(
		ctx,
		&AppendEventInput{
			FederationID:         input.FederationID,
			EventType:            pb.EventType_STATION_JOIN_APPROVED,
			PayloadBytes:         payloadBytes,
			ActorPTID:            input.ApproverActorPTID,
			ActorFederatedHandle: input.ApproverActorFederatedHandle,
			StationPeerID:        input.ApproverStationPeerID,
			ActorPrivateKey:      input.ActorPrivateKey,
		},
	)
	if err != nil {
		return nil, err
	}
	membership.ApprovedByEventID = event.EventId
	return membership, nil
}

type ApproveLeaveInput struct {
	FederationID                 string
	LeavingActorPTID             string
	LeavingActorFederatedHandle  string
	LeavingStationPeerID         string
	Reason                       string
	ApproverActorPTID            string
	ApproverActorFederatedHandle string
	ApproverStationPeerID        string
	ApproverActorPrivateKey      ed25519.PrivateKey
}

func (s *FederationService) ApproveLeaveAsSequencer(
	ctx context.Context,
	federationID string,
	leavingActorPTID string,
	leavingActorFederatedHandle string,
	leavingStationPeerID string,
	reason string,
) (*pb.LedgerEvent, error) {
	federation, err := s.federationRepo.GetByID(ctx, federationID)
	if err != nil {
		return nil, err
	}
	if federation == nil {
		return nil, fmt.Errorf("federation not found")
	}
	ledger, err := s.ledgerSvc.VerifiedLedger(ctx, federationID)
	if err != nil {
		return nil, err
	}
	actorPTID := ledger.Authority.ActorPTID
	privateKey, err := s.actorKeySvc.GetPrivateKey(ctx, actorPTID)
	if err != nil {
		return nil, err
	}
	return s.ApproveLeave(ctx, &ApproveLeaveInput{
		FederationID:                 federationID,
		LeavingActorPTID:             leavingActorPTID,
		LeavingActorFederatedHandle:  leavingActorFederatedHandle,
		LeavingStationPeerID:         leavingStationPeerID,
		Reason:                       reason,
		ApproverActorPTID:            actorPTID,
		ApproverActorFederatedHandle: ledger.Authority.ActorHandle,
		ApproverStationPeerID:        federation.SequencerStationPeerID,
		ApproverActorPrivateKey:      privateKey,
	})
}

func (s *FederationService) ApproveLeave(
	ctx context.Context,
	input *ApproveLeaveInput,
) (*pb.LedgerEvent, error) {
	federation, err := s.federationRepo.GetByID(ctx, input.FederationID)
	if err != nil {
		return nil, err
	}
	if federation == nil {
		return nil, fmt.Errorf("federation not found")
	}
	if input.LeavingStationPeerID == federation.SequencerStationPeerID {
		return nil, fmt.Errorf(
			"sequencer Station must hand over before leaving the Federation",
		)
	}
	membership, err := s.membershipRepo.GetByStation(
		ctx,
		input.FederationID,
		input.LeavingStationPeerID,
	)
	if err != nil {
		return nil, err
	}
	if membership == nil || membership.Status != "active" {
		return nil, fmt.Errorf("leaving Station is not an active member")
	}
	payload := &pb.StationLeftPayload{
		LeavingStationPeerId:        input.LeavingStationPeerID,
		LeavingActorPtid:            input.LeavingActorPTID,
		LeavingActorFederatedHandle: input.LeavingActorFederatedHandle,
		Reason:                      input.Reason,
	}
	payloadBytes, err := signedlog.Canonical(payload)
	if err != nil {
		return nil, err
	}
	event, err := s.ledgerSvc.AppendEvent(
		ctx,
		&AppendEventInput{
			FederationID:         input.FederationID,
			EventType:            pb.EventType_STATION_LEFT,
			PayloadBytes:         payloadBytes,
			ActorPTID:            input.ApproverActorPTID,
			ActorFederatedHandle: input.ApproverActorFederatedHandle,
			StationPeerID:        input.ApproverStationPeerID,
			ActorPrivateKey:      input.ApproverActorPrivateKey,
		},
	)
	if err != nil {
		return nil, err
	}
	return event, nil
}

type DeleteFederationInput struct {
	FederationID         string
	ActorPTID            string
	ActorFederatedHandle string
	StationPeerID        string
	ActorPrivateKey      ed25519.PrivateKey
}

func (s *FederationService) DeleteFederation(ctx context.Context, input *DeleteFederationInput) error {
	payload := &pb.FederationArchivedPayload{
		ArchivedByActorPtid:            input.ActorPTID,
		ArchivedByActorFederatedHandle: input.ActorFederatedHandle,
	}
	payloadBytes, err := signedlog.Canonical(payload)
	if err != nil {
		return err
	}

	_, err = s.ledgerSvc.AppendEvent(
		ctx,
		&AppendEventInput{
			FederationID:         input.FederationID,
			EventType:            pb.EventType_FEDERATION_ARCHIVED,
			PayloadBytes:         payloadBytes,
			ActorPTID:            input.ActorPTID,
			ActorFederatedHandle: input.ActorFederatedHandle,
			StationPeerID:        input.StationPeerID,
			ActorPrivateKey:      input.ActorPrivateKey,
		},
	)
	return err
}
