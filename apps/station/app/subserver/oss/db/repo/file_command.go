package repo

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrFileRevisionConflict = errors.New("oss: file metadata revision changed")
	ErrFileCommandConflict  = errors.New("oss: file command identity or receipt is inconsistent")
)

type fileTransactionKey struct{}
type fileTransaction struct {
	name string
	db   *gorm.DB
}

// Original OSS collaborators use one database transaction only when their
// database names match. This context never binds Agent or another subserver.
func fileDatabase(ctx context.Context, name string) (*gorm.DB, error) {
	if tx, ok := ctx.Value(fileTransactionKey{}).(fileTransaction); ok {
		if tx.name != name || tx.db == nil {
			return nil, ErrFileCommandConflict
		}
		return tx.db.WithContext(ctx), nil
	}
	db, err := store.GetRDS(ctx, store.WithRDSDBName(name))
	if err != nil {
		return nil, err
	}
	return db.WithContext(ctx), nil
}

func FileCommandInProgress(ctx context.Context) bool {
	_, ok := ctx.Value(fileTransactionKey{}).(fileTransaction)
	return ok
}

type FileCommandRepository interface {
	WithFileCommand(context.Context, string, string, string, string, uint64,
		func(context.Context) error) (*ossmodel.FileMeta, error)
}

func fileCommandDigest(body []byte) string {
	digest := sha256.Sum256(body)
	return hex.EncodeToString(digest[:])
}

func (r *fileRepo) WithFileCommand(
	ctx context.Context, owner, key, command, requestHash string, revision uint64,
	apply func(context.Context) error,
) (*ossmodel.FileMeta, error) {
	if owner == "" || key == "" || command == "" || len(command) > 128 ||
		len(requestHash) != 64 || revision == 0 || revision >= 9007199254740991 || apply == nil {
		return nil, ErrFileCommandConflict
	}
	db, err := r.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var result *ossmodel.FileMeta
	err = db.Transaction(func(tx *gorm.DB) error {
		var row ossmodel.FileMeta
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("owner_ptid = ? AND key = ?", owner, key).First(&row).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrFileNotFound
			}
			return err
		}
		var receipt ossmodel.FileCommand
		err := tx.Where("owner_ptid = ? AND command_id = ?", owner, command).First(&receipt).Error
		if err == nil {
			var snapshot ossmodel.FileMeta
			if receipt.RequestHash != requestHash || receipt.FileID != row.ID || receipt.FileKey != key ||
				len(receipt.Result) > 16<<10 || receipt.ResultHash != fileCommandDigest(receipt.Result) ||
				json.Unmarshal(receipt.Result, &snapshot) != nil || snapshot.ID != row.ID ||
				snapshot.OwnerPTID != owner || snapshot.Key != key || snapshot.Revision != receipt.Revision ||
				snapshot.Revision != revision+1 {
				return ErrFileCommandConflict
			}
			result = &snapshot
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if row.Revision != revision {
			return ErrFileRevisionConflict
		}
		scoped := context.WithValue(ctx, fileTransactionKey{}, fileTransaction{r.dbName, tx})
		if err := apply(scoped); err != nil {
			return err
		}
		// A database NULL must not retain the pre-restore tombstone or
		// pre-patch expiry pointer when reading the committed snapshot.
		fileID := row.ID
		row = ossmodel.FileMeta{}
		if err := tx.Where("id = ? AND owner_ptid = ? AND key = ?", fileID, owner, key).
			First(&row).Error; err != nil {
			return err
		}
		if row.Revision != revision+1 {
			return ErrFileCommandConflict
		}
		body, err := json.Marshal(&row)
		if err != nil || len(body) > 16<<10 {
			return ErrFileCommandConflict
		}
		receipt = ossmodel.FileCommand{
			OwnerPTID: owner, CommandID: command, RequestHash: requestHash,
			FileID: row.ID, FileKey: key, Revision: row.Revision,
			Result: body, ResultHash: fileCommandDigest(body), CreatedAt: time.Now().UTC(),
		}
		if err := tx.Create(&receipt).Error; err != nil {
			return err
		}
		result = &row
		return nil
	})
	return result, err
}
