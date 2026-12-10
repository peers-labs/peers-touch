package federation

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/events"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	realtime "github.com/peers-labs/peers-touch/station/frame/touch/model/realtime"
)

type LedgerEventPublisher struct {
	localActorRepo domain.LocalActorRepository
}

func NewLedgerEventPublisher(localActorRepo domain.LocalActorRepository) *LedgerEventPublisher {
	return &LedgerEventPublisher{localActorRepo: localActorRepo}
}

func (p *LedgerEventPublisher) PublishToLocalActors(ctx context.Context, event *pb.LedgerEvent) error {
	bus := events.GetBus()
	if bus == nil {
		return nil
	}

	actors, err := p.localActorRepo.List(ctx, event.FederationId)
	if err != nil {
		return fmt.Errorf("list Federation actors for publication: %w", err)
	}
	if len(actors) == 0 {
		return nil
	}

	streamEvent := &realtime.StreamEvent{
		TsUnixMs: time.Now().UnixMilli(),
		Kind: &realtime.StreamEvent_LedgerEventDelivered{
			LedgerEventDelivered: &realtime.LedgerEventDelivered{
				FederationId:           event.FederationId,
				Seq:                    event.Seq,
				EventHash:              event.EventHash,
				PrevHash:               event.PrevHash,
				EventType:              event.EventType.String(),
				PayloadBytes:           event.PayloadBytes,
				PayloadHash:            event.PayloadHash,
				ActorSignature:         event.ActorSignature,
				StationSignature:       event.StationSignature,
				SequencerSignature:     event.SequencerSignature,
				ActorPtid:              event.ActorPtid,
				ActorFederatedHandle:   event.ActorFederatedHandle,
				StationPeerId:          event.StationPeerId,
				SequencerStationPeerId: event.SequencerStationPeerId,
				CreatedAtUnixMs:        event.CreatedAtUnixMs,
			},
		},
	}

	var errs []error
	for _, actor := range actors {
		if _, pubErr := bus.Publish(actor, streamEvent); pubErr != nil {
			errs = append(errs, pubErr)
		}
	}
	return errors.Join(errs...)
}
