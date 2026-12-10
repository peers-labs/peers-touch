package providerplugin

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type fakeCipher struct{}

func (fakeCipher) SealEnrollment(inst, tokenID, plain string) (string, string, error) {
	return "enc:" + tokenID, "kv-test", nil
}
func (fakeCipher) OpenEnrollment(inst, tokenID, cipher string) (string, error) {
	return "ppet1_plain", nil
}

func newRotateTestService(t *testing.T) (*TokenService, *persistence.ProviderPluginInstallation) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:ppl-rotate-"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&persistence.ProviderPluginInstallation{}, &persistence.ProviderPluginEnrollmentToken{}); err != nil {
		t.Fatal(err)
	}
	if err := persistence.MigrateProviderPluginEnrollmentIndexes(db); err != nil {
		t.Fatal(err)
	}
	inst := &persistence.ProviderPluginInstallation{
		PluginID: "llmbox", Version: "0.2.0", Kind: persistence.ProviderPluginKindModel,
		PackagePath: "p", EntryPath: "bin", Status: persistence.ProviderPluginStatusActive, EnrollmentRequired: true,
	}
	inst.ID = uuid.NewString()
	if err := db.Create(inst).Error; err != nil {
		t.Fatal(err)
	}
	tokenRepo := persistence.NewProviderPluginEnrollmentTokenRepository(db)
	instRepo := persistence.NewProviderPluginInstallationRepository(db)
	svc := NewTokenService(tokenRepo, instRepo, fakeCipher{})
	return svc, inst
}

func TestRotateIsSingleActiveAndReturnsPlaintext(t *testing.T) {
	ctx := context.Background()
	svc, inst := newRotateTestService(t)

	first, err := svc.Mint(ctx, inst, "test")
	if err != nil {
		t.Fatal(err)
	}
	if first.Plaintext == "" {
		t.Fatal("mint must return plaintext")
	}
	issued, previous, err := svc.Rotate(ctx, inst.ID, "test")
	if err != nil {
		t.Fatalf("rotate must succeed without double-insert: %v", err)
	}
	if issued.Plaintext == "" || issued.Token.TokenID == first.Token.TokenID {
		t.Fatal("rotate must return a new plaintext token")
	}
	if previous == nil || previous.Token.Status != persistence.EnrollmentTokenRotated {
		t.Fatalf("previous token must be rotated: %+v", previous)
	}
	active, err := svc.tokens.ActiveByInstallation(ctx, inst.ID)
	if err != nil {
		t.Fatal(err)
	}
	if active.TokenID != issued.Token.TokenID {
		t.Fatalf("active=%s want %s", active.TokenID, issued.Token.TokenID)
	}
	var activeCount int64
	svc.tokens.DB().Model(&persistence.ProviderPluginEnrollmentToken{}).
		Where("installation_id = ? AND status = ?", inst.ID, persistence.EnrollmentTokenActive).Count(&activeCount)
	if activeCount != 1 {
		t.Fatalf("exactly one active token, got %d", activeCount)
	}
}
