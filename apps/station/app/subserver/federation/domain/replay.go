package domain

import (
	"context"
	"errors"
)

var (
	ErrForkDetected     = errors.New("fork detected: prev_hash mismatch")
	ErrSeqDiscontinuity = errors.New("sequence discontinuity")
)

type ReplayService struct {
	eventRepo LedgerEventRepository
	verifier  *LedgerVerifier
}

func NewReplayService(eventRepo LedgerEventRepository, hashSvc *HashService, sigSvc *SignatureService) *ReplayService {
	return &ReplayService{eventRepo: eventRepo, verifier: NewLedgerVerifier(hashSvc, sigSvc)}
}

type MaterializedState struct {
	FederationID           string
	HeadHash               []byte
	HeadSeq                uint64
	SequencerStationPeerID string
	PolicyType             string
	ActiveMemberStations   []string
	Status                 string
}

func (r *ReplayService) ReplayFromGenesis(ctx context.Context, federationID string) (*MaterializedState, error) {
	events, err := r.eventRepo.ListAll(ctx, federationID)
	if err != nil {
		return nil, err
	}
	ledger, err := r.verifier.Verify(federationID, events)
	if err != nil {
		return nil, err
	}
	return &ledger.State, nil
}
