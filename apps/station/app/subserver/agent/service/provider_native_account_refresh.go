package service

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/proto"
)

// Refresh is a compare-and-swap on the original encrypted account, not a
// management replacement. It leaves configuration, grants and pool revisions
// unchanged. Another refresh, owner replacement or deletion wins over stale
// invocation bytes.
func publishNativeAccountRefresh(ctx context.Context, record *persistence.AgentProvider,
	account *model.NativeAccount, files []providercli.NativeAccountFile,
) error {
	updated := proto.Clone(account).(*model.NativeAccount)
	updated.Files = make([]*model.NativeAccountFile, 0, len(files))
	for _, file := range files {
		updated.Files = append(updated.Files, &model.NativeAccountFile{
			Path: file.Path, Content: append([]byte(nil), file.Content...),
		})
	}
	if err := validateProviderNativeAccount(record, updated); err != nil {
		return err
	}
	sealed, err := sealProviderNativeAccount(record, updated)
	if err != nil {
		return err
	}
	db, err := NewCredentialConfigService().getDB(ctx)
	if err != nil {
		return err
	}
	// The exact ciphertext also fences refreshes which intentionally do not
	// advance the authoritative configuration/source revision.
	result := providerOwner(record).Query(db.WithContext(ctx)).Model(&persistence.AgentProvider{}).
		Where("id = ? AND name = ? AND version = ? AND key_vaults = ? AND cli_adapter_id = ? AND protocol = ? AND enabled = ?",
			record.ID, record.Name, record.Version, record.KeyVaults, record.CLIAdapterID, record.Protocol, true).
		UpdateColumn("key_vaults", sealed)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return staleProviderSource()
	}
	return nil
}
