package http

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/recovery/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/recovery/domain"
	recoverymodel "github.com/peers-labs/peers-touch/station/app/subserver/recovery/model"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type AuthenticatedActorDevice struct {
	PTID     string
	DeviceID string
}

type RecoveryApplication interface {
	StoreRecoveryRevision(
		ctx context.Context,
		command application.StoreRecoveryRevisionCommand,
	) (application.StoreRecoveryRevisionResult, error)
	ReadRecoveryHead(ctx context.Context, ptid string) (domain.Head, error)
	ReadLatestRecoveryRevision(
		ctx context.Context,
		ptid string,
	) (domain.Revision, error)
}

var _ RecoveryApplication = (*application.Service)(nil)

type ContractAdapter struct {
	application RecoveryApplication
}

func NewContractAdapter(applicationService RecoveryApplication) (*ContractAdapter, error) {
	if applicationService == nil {
		return nil, domain.NewError(
			domain.ErrorCodeInvalidArgument,
			"interface.new_contract_adapter",
			"application",
			"is required",
		)
	}
	return &ContractAdapter{application: applicationService}, nil
}

func (a *ContractAdapter) StoreRecoveryRevision(
	ctx context.Context,
	authenticated AuthenticatedActorDevice,
	request *recoverymodel.StoreRecoveryRevisionRequest,
) (*recoverymodel.StoreRecoveryRevisionResponse, error) {
	if request == nil {
		return nil, domain.NewError(
			domain.ErrorCodeInvalidArgument,
			"interface.store_recovery_revision",
			"request",
			"is required",
		)
	}
	var expected *domain.Head
	if head := request.GetExpectedHead(); head != nil {
		expected = &domain.Head{RevisionID: head.GetRevisionId(), RecoveryEpoch: head.GetRecoveryEpoch(), WritesBlocked: head.GetWritesBlocked()}
	}
	result, err := a.application.StoreRecoveryRevision(
		ctx,
		application.StoreRecoveryRevisionCommand{
			PTID:             authenticated.PTID,
			DeviceID:         authenticated.DeviceID,
			RevisionID:       request.GetRevisionId(),
			FormatVersion:    request.GetFormatVersion(),
			EncryptedArchive: append([]byte(nil), request.GetEncryptedArchive()...),
			EncryptedArchiveSHA256: append(
				[]byte(nil),
				request.GetEncryptedArchiveSha256()...,
			),
			ExpectedHead:  expected,
			RecoveryEpoch: request.GetRecoveryEpoch(),
		},
	)
	if err != nil {
		return nil, err
	}
	return &recoverymodel.StoreRecoveryRevisionResponse{
		RevisionId:             result.Revision.RevisionID,
		CreatedAt:              timestamppb.New(result.Revision.CreatedAt),
		RecoveryEpoch:          result.Revision.RecoveryEpoch,
		EncryptedArchiveSha256: result.Revision.EncryptedArchiveSHA256,
		ExactReplay:            result.Replay,
	}, nil
}

func (a *ContractAdapter) ReadRecoveryHead(ctx context.Context, authenticated AuthenticatedActorDevice) (*recoverymodel.RecoveryHead, error) {
	head, err := a.application.ReadRecoveryHead(ctx, authenticated.PTID)
	if err != nil {
		return nil, err
	}
	return headResponse(head), nil
}

func headResponse(head domain.Head) *recoverymodel.RecoveryHead {
	return &recoverymodel.RecoveryHead{RevisionId: head.RevisionID, RecoveryEpoch: head.RecoveryEpoch, WritesBlocked: head.WritesBlocked}
}

func (a *ContractAdapter) ReadLatestRecoveryRevision(
	ctx context.Context,
	authenticated AuthenticatedActorDevice,
	request *recoverymodel.ReadLatestRecoveryRevisionRequest,
) (*recoverymodel.ReadLatestRecoveryRevisionResponse, error) {
	if request == nil {
		return nil, domain.NewError(
			domain.ErrorCodeInvalidArgument,
			"interface.read_latest_recovery_revision",
			"request",
			"is required",
		)
	}
	revision, err := a.application.ReadLatestRecoveryRevision(ctx, authenticated.PTID)
	if err != nil {
		return nil, err
	}
	return &recoverymodel.ReadLatestRecoveryRevisionResponse{
		RevisionId:             revision.RevisionID,
		FormatVersion:          revision.FormatVersion,
		EncryptedArchive:       append([]byte(nil), revision.EncryptedArchive...),
		EncryptedArchiveSha256: append([]byte(nil), revision.EncryptedArchiveSHA256...),
		CreatedAt:              timestamppb.New(revision.CreatedAt),
		RecoveryEpoch:          revision.RecoveryEpoch,
	}, nil
}
