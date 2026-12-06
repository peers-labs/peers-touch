package actor

import (
	"context"
	"crypto/ed25519"
	"errors"
	"path/filepath"
	"testing"
	"time"

	model "github.com/peers-labs/peers-touch/station/frame/touch/model"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestDeviceSigningKeyTransactionReadsCurrentAuthority(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "keys.db")+"?_txlock=immediate"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	pool.SetMaxOpenConns(1)
	keys := NewDeviceStore(db)
	if err := keys.AutoMigrate(); err != nil {
		t.Fatal(err)
	}
	record := &DeviceRecord{
		Ptid: "public-transaction-actor", DeviceID: "public-device", SigningKeyID: "public-key",
		PublicKey:          make([]byte, ed25519.PublicKeySize),
		VerificationSource: int32(model.ActorSigningKeyVerificationSource_ACTOR_SIGNING_KEY_VERIFICATION_SOURCE_LOCAL_DEVICE_REGISTRATION),
		CreatedAt:          time.Now(),
	}
	if err := db.Create(record).Error; err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	for _, invalid := range []*gorm.DB{nil, {}, db} {
		if _, err := keys.ResolveSigningKeyInTransaction(ctx, invalid,
			record.Ptid, record.DeviceID, record.SigningKeyID); err == nil {
			t.Fatal("device key read accepted a non-transaction handle")
		}
	}
	rollback := errors.New("public fixture rollback")
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if _, err := keys.ResolveSigningKeyInTransaction(ctx, tx,
			record.Ptid, record.DeviceID, record.SigningKeyID); err != nil {
			return err
		}
		if err := tx.Model(record).Update("revoked", true).Error; err != nil {
			return err
		}
		if _, err := keys.ResolveSigningKeyInTransaction(ctx, tx,
			record.Ptid, record.DeviceID, record.SigningKeyID); !errors.Is(err, ErrDeviceSigningKeyNotFound) {
			t.Fatalf("transaction did not see its authority reduction: %v", err)
		}
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatal(err)
	}
	if _, err := keys.ResolveSigningKey(ctx, record.Ptid, record.DeviceID, record.SigningKeyID); err != nil {
		t.Fatalf("rollback changed original authority: %v", err)
	}
	otherDB, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "other.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	otherPool, err := otherDB.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer otherPool.Close()
	if err := otherDB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if _, err := keys.ResolveSigningKeyInTransaction(ctx, tx,
			record.Ptid, record.DeviceID, record.SigningKeyID); err == nil {
			t.Fatal("device key read accepted another authority store")
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}
