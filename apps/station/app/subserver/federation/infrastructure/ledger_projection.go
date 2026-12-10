package infrastructure

import (
	"bytes"
	"context"
	"fmt"
	"sort"

	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	"gorm.io/gorm"
)

// This bounded, process-local cache holds only states authenticated by this
// committer and published after transaction success. It is not a trust store.
// A cold/mismatched head is always reconstructed from the signed ledger.
const verifiedHeadLimit = 32

func (c *ledgerEventCommitter) verifiedHead(
	ctx context.Context, tx *gorm.DB, federation *federationModel, seq uint64,
) (*domain.VerifiedLedger, error) {
	if seq == 0 {
		return nil, nil
	}
	if seq != uint64(federation.HeadSeq)+1 {
		return nil, domain.ErrSeqDiscontinuity
	}
	c.mu.Lock()
	cached := c.verifiedHeads[federation.FederationID]
	c.mu.Unlock()
	if cached != nil && cached.State.HeadSeq == uint64(federation.HeadSeq) &&
		bytes.Equal(cached.State.HeadHash, federation.HeadHash) &&
		cached.State.Status == federation.Status &&
		cached.Authority.StationPeerID == federation.SequencerStationPeerID {
		return cached, nil
	}
	history, err := (&ledgerEventRepo{db: tx}).ListAll(ctx, federation.FederationID)
	if err != nil {
		return nil, err
	}
	verified, err := domain.NewLedgerVerifier(domain.NewHashService(), domain.NewSignatureService()).
		Verify(federation.FederationID, history)
	if err != nil {
		return nil, err
	}
	if verified.State.HeadSeq != uint64(federation.HeadSeq) ||
		!bytes.Equal(verified.State.HeadHash, federation.HeadHash) ||
		verified.State.Status != federation.Status ||
		verified.Authority.StationPeerID != federation.SequencerStationPeerID {
		return nil, fmt.Errorf("Federation projection does not match authenticated history")
	}
	return verified, nil
}

func (c *ledgerEventCommitter) rememberHead(verified *domain.VerifiedLedger) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.verifiedHeads == nil {
		c.verifiedHeads = make(map[string]*domain.VerifiedLedger)
	}
	id := verified.State.FederationID
	if _, exists := c.verifiedHeads[id]; !exists {
		if len(c.headOrder) == verifiedHeadLimit {
			delete(c.verifiedHeads, c.headOrder[0])
			c.headOrder = c.headOrder[1:]
		}
		c.headOrder = append(c.headOrder, id)
	}
	c.verifiedHeads[id] = verified
}

// Persist only records changed by the domain transition. Persistence does not
// decode event types or decide roles, membership, or authority.
func persistLedgerProjection(ctx context.Context, tx *gorm.DB, before, after *domain.VerifiedLedger) error {
	peers := make([]string, 0, len(after.Memberships))
	for peerID, member := range after.Memberships {
		if before == nil || before.Memberships[peerID] == nil || *before.Memberships[peerID] != *member {
			peers = append(peers, peerID)
		}
	}
	sort.Strings(peers)
	for _, peerID := range peers {
		if err := (&membershipRepo{db: tx}).Upsert(ctx, after.Memberships[peerID]); err != nil {
			return err
		}
	}
	actors := make([]string, 0, len(after.ActorRoles))
	for actorPTID, role := range after.ActorRoles {
		if before == nil || before.ActorRoles[actorPTID] == nil || *before.ActorRoles[actorPTID] != *role {
			actors = append(actors, actorPTID)
		}
	}
	sort.Strings(actors)
	roles := &actorRoleRepo{db: tx}
	for _, actorPTID := range actors {
		if err := roles.Upsert(ctx, after.ActorRoles[actorPTID]); err != nil {
			return err
		}
	}
	if before != nil {
		actors = actors[:0]
		for actorPTID := range before.ActorRoles {
			if after.ActorRoles[actorPTID] == nil {
				actors = append(actors, actorPTID)
			}
		}
		sort.Strings(actors)
		for _, actorPTID := range actors {
			if err := roles.Revoke(ctx, after.State.FederationID, actorPTID); err != nil {
				return err
			}
		}
	}
	return nil
}
