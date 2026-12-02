package conversation

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/application/ports"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain/valueobject"
	deliveryinfra "github.com/peers-labs/peers-touch/station/app/subserver/conversation/infrastructure/delivery"
	federationdelivery "github.com/peers-labs/peers-touch/station/frame/core/federation/delivery"
	chatmodel "github.com/peers-labs/peers-touch/station/frame/touch/model/chat"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type deviceDeliveryWakeTestTransaction struct {
	*productionPostCommitTestRegistrar
	database *gorm.DB
}

func (t *deviceDeliveryWakeTestTransaction) DB() *gorm.DB {
	return t.database
}

func (*deviceDeliveryWakeTestTransaction) Outbox() federationdelivery.OutboxWriter {
	return nil
}

type deviceDeliveryWakeTestUnregisteredTransaction struct {
	database *gorm.DB
}

func (t *deviceDeliveryWakeTestUnregisteredTransaction) DB() *gorm.DB {
	return t.database
}

func (*deviceDeliveryWakeTestUnregisteredTransaction) Outbox() federationdelivery.OutboxWriter {
	return nil
}

type deviceDeliveryWakeTestPublisher struct {
	ProductionRealtime
	productionPostCommitTestPublisher
}

func (p *deviceDeliveryWakeTestPublisher) NotifyCommitted(
	ctx context.Context, deliveries []ports.CommittedDelivery,
) error {
	return p.productionPostCommitTestPublisher.NotifyCommitted(ctx, deliveries)
}

func TestProductionDeviceDeliveryRegistersWakeAfterOuterCommit(t *testing.T) {
	fixture := newProductionAdapterFixture(t)
	registrar := &productionPostCommitTestRegistrar{}
	publisher := &deviceDeliveryWakeTestPublisher{}
	port := &productionDeviceDeliveryPort{
		composition: &ProductionComposition{
			transactionalAdapters: fixture.factory,
			realtime:              publisher,
		},
	}
	payload := []byte("opaque-command-result")
	itemID := valueobject.HashBytes([]byte("remote-item")).String()
	intent := ports.DeviceInboxIntent{
		IntentID:       itemID,
		ConversationID: "remote-conversation",
		EventID:        "remote-event",
		EventSequence:  1,
		Recipient:      fixture.alice,
		IdempotencyKey: itemID,
		PayloadKind:    ports.DeviceInboxPayloadCommandResult,
		OpaquePayload:  payload,
		PayloadHash:    valueobject.HashBytes(payload),
		CreatedAt:      productionAdapterTestTime,
	}
	ctx := context.Background()
	err := fixture.db.Transaction(func(database *gorm.DB) error {
		replay, err := port.ApplyDeviceDelivery(
			ctx,
			&deviceDeliveryWakeTestTransaction{
				productionPostCommitTestRegistrar: registrar,
				database:                          database,
			},
			intent,
			"station-b",
		)
		if err != nil {
			return err
		}
		if replay {
			t.Fatal("fresh remote delivery was classified as replay")
		}
		if len(publisher.deliveries) != 0 {
			t.Fatal("device wake escaped before the outer transaction committed")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	var queued deliveryinfra.DeviceQueueItemModel
	if err := fixture.db.Where("item_id = ?", intent.IntentID).First(&queued).Error; err != nil {
		t.Fatal(err)
	}
	if len(registrar.callbacks) != 1 {
		t.Fatalf("committed remote item has %d device wake callbacks; want 1", len(registrar.callbacks))
	}
	if err := registrar.callbacks[0](ctx); err != nil {
		t.Fatal(err)
	}
	if len(publisher.deliveries) != 1 ||
		publisher.deliveries[0].Recipient != intent.Recipient ||
		publisher.deliveries[0].EventID != intent.EventID {
		t.Fatalf("post-commit device wake = %+v", publisher.deliveries)
	}
	replayRegistrar := &productionPostCommitTestRegistrar{}
	if err := fixture.db.Transaction(func(database *gorm.DB) error {
		replay, err := port.ApplyDeviceDelivery(
			ctx,
			&deviceDeliveryWakeTestTransaction{
				productionPostCommitTestRegistrar: replayRegistrar,
				database:                          database,
			},
			intent,
			"station-b",
		)
		if err != nil {
			return err
		}
		if !replay {
			t.Fatal("the same inbox item did not replay")
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if len(replayRegistrar.callbacks) != 0 {
		t.Fatal("replayed inbox item registered another wake")
	}
}

func TestProductionDeviceDeliveryWithoutPostCommitRegistrarRollsBackQueue(t *testing.T) {
	fixture := newProductionAdapterFixture(t)
	publisher := &deviceDeliveryWakeTestPublisher{}
	port := &productionDeviceDeliveryPort{
		composition: &ProductionComposition{
			transactionalAdapters: fixture.factory,
			realtime:              publisher,
		},
	}
	payload := []byte("opaque-command-result")
	itemID := valueobject.HashBytes([]byte("unregistered-remote-item")).String()
	intent := ports.DeviceInboxIntent{
		IntentID:       itemID,
		ConversationID: "remote-conversation",
		EventID:        "remote-event",
		EventSequence:  1,
		Recipient:      fixture.alice,
		IdempotencyKey: itemID,
		PayloadKind:    ports.DeviceInboxPayloadCommandResult,
		OpaquePayload:  payload,
		PayloadHash:    valueobject.HashBytes(payload),
		CreatedAt:      productionAdapterTestTime,
	}
	err := fixture.db.Transaction(func(database *gorm.DB) error {
		_, err := port.ApplyDeviceDelivery(
			context.Background(),
			&deviceDeliveryWakeTestUnregisteredTransaction{database: database},
			intent,
			"station-b",
		)
		return err
	})
	if err == nil {
		t.Fatal("delivery without a post-commit registrar was accepted")
	}
	var queued int64
	if err := fixture.db.Model(&deliveryinfra.DeviceQueueItemModel{}).
		Where("item_id = ?", itemID).Count(&queued).Error; err != nil {
		t.Fatal(err)
	}
	if queued != 0 || len(publisher.deliveries) != 0 {
		t.Fatal("failed outer transaction retained an inbox item or published a wake")
	}
}

func TestProductionAuthorityResultRegistersWakeAfterOuterCommit(t *testing.T) {
	fixture := newProductionAdapterFixture(t)
	registrar := &productionPostCommitTestRegistrar{}
	publisher := &deviceDeliveryWakeTestPublisher{}
	command := &chatmodel.ChatCommand{
		CommandId:              "remote-command",
		ConversationId:         "remote-conversation",
		AuthorityStationPeerId: "station-b",
		Sender: &chatmodel.CryptoEndpoint{
			Ptid:     string(fixture.alice.Actor),
			DeviceId: string(fixture.alice.Device),
		},
	}
	commandBytes, err := proto.Marshal(command)
	if err != nil {
		t.Fatal(err)
	}
	commandHash := valueobject.HashBytes(commandBytes)
	proposalBytes, err := proto.Marshal(&chatmodel.ConversationCommandProposal{
		Command:       command,
		CommandSha256: commandHash.Bytes(),
		ActorPtid:     string(fixture.alice.Actor),
		ActorDeviceId: string(fixture.alice.Device),
	})
	if err != nil {
		t.Fatal(err)
	}
	frameBytes, err := proto.Marshal(&federationdelivery.Frame{
		OpaquePayload: proposalBytes,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Create(&federationdelivery.OutboxRecord{
		FrameID:             "originating-proposal",
		SourceStationPeerID: "station-a",
		TargetStationPeerID: "station-b",
		IdempotencyKey:      command.CommandId,
		PayloadKind:         int32(federationdelivery.PayloadKindConversationAuthorityCommand),
		PayloadID:           command.CommandId,
		OrderingKey:         command.ConversationId,
		FrameBytes:          frameBytes,
		PayloadSHA256:       valueobject.HashBytes(proposalBytes).Bytes(),
		CanonicalSHA256:     valueobject.HashBytes(frameBytes).Bytes(),
		State:               federationdelivery.OutboxStatePending,
		NextAttemptAt:       productionAdapterTestTime,
		ExpiresAt:           productionAdapterTestTime.Add(time.Hour),
		CreatedAt:           productionAdapterTestTime,
	}).Error; err != nil {
		t.Fatal(err)
	}
	port := &productionAuthorityResultPort{
		composition: &ProductionComposition{
			transactionalAdapters: fixture.factory,
			realtime:              publisher,
			clock:                 productionAdapterTestClock{now: productionAdapterTestTime},
		},
	}
	result := &chatmodel.ConversationCommandResultDelivery{
		CommandId:      command.CommandId,
		ConversationId: command.ConversationId,
		Result: &chatmodel.ConversationCommandProposalResult{
			CommandId:  command.CommandId,
			RejectCode: chatmodel.ConversationCommandRejectCode_CONVERSATION_COMMAND_REJECT_CODE_INVALID_PROPOSAL,
		},
	}
	ctx := context.Background()
	if err := fixture.db.Transaction(func(database *gorm.DB) error {
		replay, err := port.ApplyAuthorityResult(
			ctx,
			&deviceDeliveryWakeTestTransaction{
				productionPostCommitTestRegistrar: registrar,
				database:                          database,
			},
			result,
			commandHash.Bytes(),
			"station-b",
		)
		if err != nil {
			return err
		}
		if replay || len(publisher.deliveries) != 0 {
			t.Fatal("fresh result replayed or woke its device before outer commit")
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var queued deliveryinfra.DeviceQueueItemModel
	if err := fixture.db.Where("conversation_id = ?", command.ConversationId).
		First(&queued).Error; err != nil {
		t.Fatal(err)
	}
	if len(registrar.callbacks) != 1 {
		t.Fatalf("committed command result has %d device wake callbacks; want 1", len(registrar.callbacks))
	}
	if err := registrar.callbacks[0](ctx); err != nil {
		t.Fatal(err)
	}
	if len(publisher.deliveries) != 1 ||
		publisher.deliveries[0].Recipient != fixture.alice ||
		publisher.deliveries[0].EventID != valueobject.EventID(queued.EventID) {
		t.Fatalf("post-commit command result wake = %+v", publisher.deliveries)
	}
}
