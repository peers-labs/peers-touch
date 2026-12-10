package federation

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"math"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/federation/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	log "github.com/peers-labs/peers-touch/station/frame/core/logger"
)

const syncPageLimit = 100

type RemoteLedgerFetcher interface {
	FetchHead(ctx context.Context, endpoint, targetPeerID, federationID string) (headHash []byte, headSeq uint64, err error)
	FetchEvents(ctx context.Context, endpoint, targetPeerID, federationID string, fromSeq uint64, limit uint32) ([]*pb.LedgerEvent, error)
}

type RemoteGovernanceClient interface {
	ResolveStationIdentity(
		ctx context.Context,
		endpoint string,
	) (*RemoteStationIdentity, error)
	SubmitProposal(ctx context.Context, endpoint, targetPeerID string, req *pb.SubmitProposalRequest) (*pb.SubmitProposalResponse, error)
}

type LocalLedgerEventPublisher interface {
	PublishToLocalActors(context.Context, *pb.LedgerEvent) error
}

type LedgerSyncManager struct {
	mu       sync.Mutex
	running  bool
	cancel   context.CancelFunc
	wg       sync.WaitGroup
	interval time.Duration

	ledgerSvc      *application.LedgerService
	federationRepo domain.FederationRepository
	eventRepo      domain.LedgerEventRepository
	syncCursorRepo domain.SyncCursorRepository
	membershipRepo domain.MembershipRepository
	publisher      LocalLedgerEventPublisher
	fetcher        RemoteLedgerFetcher
	localStationID string
}

func NewLedgerSyncManager(
	ledgerSvc *application.LedgerService,
	federationRepo domain.FederationRepository,
	eventRepo domain.LedgerEventRepository,
	syncCursorRepo domain.SyncCursorRepository,
	membershipRepo domain.MembershipRepository,
	publisher LocalLedgerEventPublisher,
	fetcher RemoteLedgerFetcher,
	localStationID string,
) *LedgerSyncManager {
	return &LedgerSyncManager{
		interval:       30 * time.Second,
		ledgerSvc:      ledgerSvc,
		federationRepo: federationRepo,
		eventRepo:      eventRepo,
		syncCursorRepo: syncCursorRepo,
		membershipRepo: membershipRepo,
		publisher:      publisher,
		fetcher:        fetcher,
		localStationID: localStationID,
	}
}

func (m *LedgerSyncManager) Start(ctx context.Context) {
	m.mu.Lock()
	if m.running {
		m.mu.Unlock()
		return
	}
	m.running = true
	runCtx, cancel := context.WithCancel(ctx)
	m.cancel = cancel
	m.wg.Add(1)
	m.mu.Unlock()

	go m.run(runCtx)
	log.Infof(ctx, "[federation-sync] started, interval=%s", m.interval)
}

func (m *LedgerSyncManager) Stop() {
	m.mu.Lock()
	if !m.running {
		m.mu.Unlock()
		return
	}
	m.running = false
	m.cancel()
	m.mu.Unlock()

	m.wg.Wait()
}

func (m *LedgerSyncManager) run(ctx context.Context) {
	defer m.wg.Done()
	ticker := time.NewTicker(m.interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			m.safeTick(ctx)
		}
	}
}

func (m *LedgerSyncManager) safeTick(ctx context.Context) {
	defer func() {
		if r := recover(); r != nil {
			log.Errorf(ctx, "[federation-sync] panic recovered: %v", r)
		}
	}()
	m.syncAllFederations(ctx)
}

func (m *LedgerSyncManager) syncAllFederations(ctx context.Context) {
	if m.localStationID == "" {
		m.localStationID = localStationPeerID()
		if m.localStationID == "" {
			log.Warnf(ctx, "[federation-sync] Station peer identity unavailable, skipping tick")
			return
		}
	}

	feds, err := m.federationRepo.ListByStation(ctx, "")
	if err != nil {
		log.Warnf(ctx, "[federation-sync] failed to list federations: %v", err)
		return
	}

	for _, fed := range feds {
		if err := m.syncFederation(ctx, fed); err != nil {
			log.Warnf(ctx, "[federation-sync] sync failed for %s: %v", fed.FederationID, err)
		}
	}
}

func (m *LedgerSyncManager) syncFederation(ctx context.Context, fed *domain.FederationRecord) error {
	if fed == nil {
		return fmt.Errorf("Federation is required for sync")
	}
	// SSE/import may have committed a handover since this tick listed the
	// federations. Routing always follows the durable current authority.
	current, err := m.federationRepo.GetByID(ctx, fed.FederationID)
	if err != nil {
		return err
	}
	if current == nil {
		return fmt.Errorf("Federation not found: %s", fed.FederationID)
	}
	fed = current
	if fed.SequencerStationPeerID == m.localStationID {
		return nil
	}

	if m.fetcher == nil {
		return fmt.Errorf("remote ledger fetcher is unavailable")
	}

	sequencerMembership, err := m.membershipRepo.GetByStation(ctx, fed.FederationID, fed.SequencerStationPeerID)
	if err != nil {
		return err
	}
	if sequencerMembership == nil || sequencerMembership.Status != "active" {
		return fmt.Errorf("active Sequencer membership is unavailable")
	}
	endpoint := sequencerMembership.StationURL
	if endpoint == "" {
		return fmt.Errorf("Sequencer endpoint is unavailable")
	}

	remoteHeadHash, remoteHeadSeq, err := m.fetcher.FetchHead(ctx, endpoint, fed.SequencerStationPeerID, fed.FederationID)
	if err != nil {
		return fmt.Errorf("fetch head from %s: %w", endpoint, err)
	}
	if len(remoteHeadHash) != 32 || remoteHeadSeq > math.MaxInt64 {
		return fmt.Errorf("remote ledger head is invalid")
	}

	headEvent, err := m.eventRepo.GetHead(ctx, fed.FederationID)
	if err != nil {
		return err
	}
	if headEvent == nil {
		return fmt.Errorf("Federation has no committed genesis")
	}
	localSeq := headEvent.Seq

	if remoteHeadSeq <= localSeq {
		return m.recordSyncProgress(ctx, fed, remoteHeadHash, remoteHeadSeq, "healthy", nil)
	}

	events, err := m.fetcher.FetchEvents(ctx, endpoint, fed.SequencerStationPeerID, fed.FederationID, localSeq+1, syncPageLimit)
	if err != nil {
		return m.recordSyncProgress(ctx, fed, remoteHeadHash, remoteHeadSeq, "remote_unreachable",
			fmt.Errorf("fetch events from %s: %w", endpoint, err))
	}
	if len(events) == 0 || len(events) > syncPageLimit {
		return m.recordSyncProgress(ctx, fed, remoteHeadHash, remoteHeadSeq, "lagging",
			fmt.Errorf("remote ledger page size is invalid: %d", len(events)))
	}

	for _, event := range events {
		if event == nil || event.FederationId != fed.FederationID {
			return m.recordSyncProgress(ctx, fed, remoteHeadHash, remoteHeadSeq, "lagging",
				fmt.Errorf("remote page contains a nil or mismatched Federation event"))
		}
		if err := m.ApplyRemoteEvent(ctx, event); err != nil {
			status := "lagging"
			if errors.Is(err, domain.ErrForkDetected) {
				status = "fork_detected"
			}
			return m.recordSyncProgress(ctx, fed, remoteHeadHash, remoteHeadSeq, status,
				fmt.Errorf("apply event seq=%d: %w", event.Seq, err))
		}
	}

	// One bounded page per tick. A short page need not cover the advertised
	// head, and overlapping duplicates must not move progress backwards.
	return m.recordSyncProgress(ctx, fed, remoteHeadHash, remoteHeadSeq, "healthy", nil)
}

func (m *LedgerSyncManager) recordSyncProgress(
	ctx context.Context, fed *domain.FederationRecord, headHash []byte, headSeq uint64,
	status string, cause error,
) error {
	head, err := m.eventRepo.GetHead(ctx, fed.FederationID)
	if err != nil {
		return errors.Join(cause, err)
	}
	if head == nil {
		return errors.Join(cause, fmt.Errorf("Federation has no committed genesis"))
	}
	if head.Seq < headSeq {
		if status == "healthy" {
			status = "lagging"
		}
	} else {
		observed, err := m.eventRepo.GetBySeq(ctx, fed.FederationID, headSeq)
		if err != nil {
			return errors.Join(cause, err)
		}
		if observed == nil || !bytes.Equal(observed.EventHash, headHash) {
			status = "fork_detected"
			cause = errors.Join(cause, domain.ErrForkDetected)
		}
	}
	cursor := &domain.SyncCursorRecord{
		FederationID:        fed.FederationID,
		RemoteStationPeerID: fed.SequencerStationPeerID,
		LastSeenHeadHash:    headHash,
		LastSeenHeadSeq:     headSeq,
		LastAppliedSeq:      head.Seq,
		Status:              status,
	}
	if err := m.syncCursorRepo.Upsert(ctx, cursor); err != nil {
		return errors.Join(cause, fmt.Errorf("persist sync cursor for %s: %w", fed.FederationID, err))
	}
	return cause
}

func (m *LedgerSyncManager) ApplyRemoteEvent(ctx context.Context, event *pb.LedgerEvent) error {
	if event == nil {
		return fmt.Errorf("remote Federation event is required")
	}
	fed, err := m.federationRepo.GetByID(ctx, event.FederationId)
	if err != nil {
		return err
	}
	if fed == nil {
		return fmt.Errorf("federation not found: %s", event.FederationId)
	}

	inserted, err := m.ledgerSvc.CommitRemoteEvent(ctx, event)
	if err != nil {
		return err
	}

	if !inserted || m.publisher == nil {
		return nil
	}
	// This is a wake hint over an already committed ledger. Publication
	// failure is surfaced, but does not undo the ledger or invite duplicates;
	// the next poll reads the durable head and clients can fetch that ledger.
	return m.publisher.PublishToLocalActors(ctx, event)
}
