package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	touchactor "github.com/peers-labs/peers-touch/station/frame/touch/actor"
)

func TestRecoveryReceiptUsesOriginalDeviceStoreOnSingleConnection(t *testing.T) {
	fixture, envelope, receipt := preparedRecoveryReceipt(t, "original-device-store")
	signRecoveryReceipt(t, fixture, envelope, receipt)
	useOriginalRecoveryDeviceStore(t, fixture)
	pool, err := fixture.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	before := pool.Stats()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	response, err := fixture.service.SubmitRecoveryReceipt(ctx,
		&model.SubmitClientCapabilityRecoveryReceiptRequest{Receipt: receipt})
	if err != nil || !response.GetResult().GetAccepted() {
		t.Fatalf("original device store recovery did not settle: code=%s error=%v",
			response.GetResult().GetErrorCode(), err)
	}
	if after := pool.Stats(); after.WaitCount != before.WaitCount {
		t.Fatal("recovery requested a second connection while holding its transaction")
	}
	replay, err := fixture.service.SubmitRecoveryReceipt(ctx,
		&model.SubmitClientCapabilityRecoveryReceiptRequest{Receipt: receipt})
	if err != nil || !replay.GetResult().GetAccepted() ||
		!replay.GetResult().GetReplayed() ||
		replay.GetResult().GetResultId() != response.GetResult().GetResultId() ||
		replay.GetResult().GetContinuationId() != response.GetResult().GetContinuationId() {
		t.Fatal("original device store recovery lost its immutable acknowledgement")
	}
	var count int64
	if err := fixture.db.WithContext(ctx).Model(&persistence.Conversation{}).Count(&count).Error; err != nil {
		t.Fatalf("conversation read after recovery failed: %v", err)
	}
}

func useOriginalRecoveryDeviceStore(t *testing.T, fixture toolDispatchFixture) {
	t.Helper()
	keys := touchactor.NewDeviceStore(fixture.db)
	if err := keys.AutoMigrate(); err != nil {
		t.Fatal(err)
	}
	publicKey, _ := deterministicProofTestKey()
	if err := keys.RegisterLocal(context.Background(), fixture.actorID,
		fixture.deviceID, "public recovery fixture", "fixture-station",
		proofTestSigningKeyID, publicKey, 1); err != nil {
		t.Fatal(err)
	}
	fixture.service.capabilityProof.resolver = keys
	pool, err := fixture.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	pool.SetMaxOpenConns(1)
	pool.SetMaxIdleConns(1)
}

func TestRecoveryReceiptRejectsOriginalDeviceStoreTrustReduction(t *testing.T) {
	for _, test := range []struct {
		name   string
		column string
		value  any
	}{
		{"revoked", "revoked", true},
		{"rotated", "signing_key_id", "other-fixture-key"},
		{"unverified", "verification_source", 0},
		{"malformed", "public_key", []byte("invalid")},
	} {
		t.Run(test.name, func(t *testing.T) {
			fixture, envelope, receipt := preparedRecoveryReceipt(t, "trust-"+test.name)
			signRecoveryReceipt(t, fixture, envelope, receipt)
			useOriginalRecoveryDeviceStore(t, fixture)
			if err := fixture.db.Model(&touchactor.DeviceRecord{}).
				Where("ptid = ? AND device_id = ?", fixture.actorID, fixture.deviceID).
				Update(test.column, test.value).Error; err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			response, err := fixture.service.SubmitRecoveryReceipt(ctx,
				&model.SubmitClientCapabilityRecoveryReceiptRequest{Receipt: receipt})
			if err != nil || response.GetResult().GetAccepted() ||
				response.GetResult().GetErrorCode() != model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_RECOVERY_DEVICE_KEY_REVOKED {
				t.Fatalf("recovery trust reduction was not rejected: code=%s error=%v",
					response.GetResult().GetErrorCode(), err)
			}
			var count int64
			if err := fixture.db.WithContext(ctx).Model(&persistence.ToolResult{}).Count(&count).Error; err != nil || count != 0 {
				t.Fatalf("rejected recovery persisted a result: count=%d error=%v", count, err)
			}
			var credential persistence.ReceiptRecoveryCredential
			if err := fixture.db.WithContext(ctx).First(&credential,
				"id = ?", envelope.GetRecoveryCredential().GetCredentialId()).Error; err != nil {
				t.Fatal(err)
			}
			if credential.ConsumedAt != nil {
				t.Fatal("rejected recovery consumed the one-time acknowledgement")
			}
		})
	}
}
