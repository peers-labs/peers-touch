package conversation

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"net/http"
	"strconv"

	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/application/ports"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/application/query"
	conversationdomain "github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain/aggregate"
	domainevent "github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain/event"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain/valueobject"
	federationruntime "github.com/peers-labs/peers-touch/station/frame/core/federation"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	chatmodel "github.com/peers-labs/peers-touch/station/frame/touch/model/chat"
	"google.golang.org/protobuf/proto"
)

func (s *subServer) handleReadConversationRecoveryHistory(
	ctx context.Context,
	request *chatmodel.ReadConversationRecoveryHistoryRequest,
) (*chatmodel.ReadConversationRecoveryHistoryResponse, error) {
	if request.GetAfterSeq() < 0 || request.GetLimit() < 0 ||
		request.GetLimit() > maximumConversationQueryLimit ||
		(request.GetLimit() == 0 && request.GetAfterSeq() != 0) {
		return nil, server.BadRequest("invalid recovery history page bounds")
	}
	actor, err := authenticatedConversationPTID(ctx)
	if err != nil {
		return nil, err
	}
	view, err := s.authenticatedConversationView(ctx, request.GetConversationId())
	if err != nil {
		return nil, err
	}
	snapshot := view.Conversation
	federation := snapshot.Scope.FederationIDOrEmpty()
	if snapshot.AuthorityStation == s.localStation {
		response, err := s.composition.readRecoveryHistory(
			ctx, snapshot.ID, actor, s.localStation, federation, snapshot.AuthorityEpoch,
			request.GetAfterSeq(), request.GetLimit(),
		)
		return response, mapProductionConversationError(ctx, err)
	}
	if view.Source != query.SourceFollower || federation == "" {
		return nil, server.Forbidden("conversation has no verified recovery authority route")
	}
	runtime, err := s.composition.FederationRuntime()
	if err != nil {
		return nil, mapProductionConversationError(ctx, err)
	}
	response := &chatmodel.SyncAuthorityConversationEventsResponse{}
	peerRequest := &chatmodel.SyncAuthorityConversationEventsRequest{
		FederationId: string(federation), ConversationId: string(snapshot.ID),
		AuthorityEpoch: int64(snapshot.AuthorityEpoch), AfterGroupSeq: request.GetAfterSeq(),
		Limit: request.GetLimit(), ForActorRecovery: true, RecoveryNonce: make([]byte, sha256.Size),
	}
	if _, err := rand.Read(peerRequest.RecoveryNonce); err != nil {
		return nil, mapProductionConversationError(ctx, err)
	}
	err = runtime.CallPeer(ctx, federationruntime.PeerCall{
		TargetStationPeerID: string(snapshot.AuthorityStation),
		Route:               federationruntime.PeerRouteConversationEventSync,
		Subject:             string(actor),
		Claims: map[string]string{
			federationruntime.ClaimFederationID:   string(federation),
			federationruntime.ClaimConversationID: string(snapshot.ID),
			federationruntime.ClaimAuthorityEpoch: strconv.FormatInt(int64(snapshot.AuthorityEpoch), 10),
		},
		Request:  peerRequest,
		Response: response,
	})
	if err != nil {
		return nil, mapProductionConversationError(ctx, err)
	}
	head := response.GetRecoveryHead()
	if head.GetSource() != chatmodel.ConversationPublicHeadSource_CONVERSATION_PUBLIC_HEAD_SOURCE_AUTHORITY ||
		head.GetAuthorityStationPeerId() != string(snapshot.AuthorityStation) ||
		head.GetConversationId() != string(snapshot.ID) ||
		head.GetFederationId() != string(federation) ||
		head.GetAuthorityEpoch() != int64(snapshot.AuthorityEpoch) ||
		len(response.GetEvents()) > int(request.GetLimit()) {
		return nil, server.NewHandlerError(http.StatusBadGateway, "invalid conversation recovery authority response")
	}
	signed, err := recoveryHistorySigningBytes(peerRequest, response)
	if err != nil {
		return nil, mapProductionConversationError(ctx, err)
	}
	if err := runtime.VerifyPeerSignature(ctx, string(snapshot.AuthorityStation), response.GetRecoverySigningKeyId(), signed, response.GetRecoverySignature()); err != nil {
		return nil, server.NewHandlerErrorWithCause(http.StatusBadGateway, "unverified conversation recovery authority response", err)
	}
	return &chatmodel.ReadConversationRecoveryHistoryResponse{Head: head, Events: response.GetEvents()}, nil
}

func recoveryHistorySigningBytes(
	request *chatmodel.SyncAuthorityConversationEventsRequest,
	response *chatmodel.SyncAuthorityConversationEventsResponse,
) ([]byte, error) {
	requestBytes, err := deterministicProductionProto(request)
	if err != nil {
		return nil, err
	}
	unsigned := proto.Clone(response).(*chatmodel.SyncAuthorityConversationEventsResponse)
	unsigned.RecoverySignature = nil
	responseBytes, err := deterministicProductionProto(unsigned)
	if err != nil {
		return nil, err
	}
	requestHash, responseHash := sha256.Sum256(requestBytes), sha256.Sum256(responseBytes)
	transcript := append([]byte("peers-touch.chat.recovery-history.v1\x00"), requestHash[:]...)
	return append(transcript, responseHash[:]...), nil
}

// The follower contributes only the route. Membership and the snapshot are
// read at the authority on every request; events never extend beyond that head.
func (c *ProductionComposition) readRecoveryHistory(
	ctx context.Context,
	id valueobject.ConversationID,
	actor valueobject.PTID,
	home valueobject.StationID,
	federation valueobject.FederationID,
	authorityEpoch valueobject.AuthorityEpoch,
	after int64,
	limit int32,
) (*chatmodel.ReadConversationRecoveryHistoryResponse, error) {
	var snapshot aggregate.Snapshot
	var records []domainevent.Record
	err := c.UnitOfWork.Execute(ctx, func(tx ports.Transaction) error {
		var err error
		snapshot, err = tx.Repositories.Authority.Get(ctx, id)
		if err != nil {
			return err
		}
		if err := requireRecoveryHistoryMembership(snapshot, c.localStation, actor, home, federation, authorityEpoch); err != nil {
			return err
		}
		if home != c.localStation {
			active, err := tx.Federation.IsActiveStation(ctx, federation, home)
			if err != nil {
				return err
			}
			if !active {
				return recoveryHistoryUnauthorized()
			}
		}
		boundedLimit := min(int64(limit), int64(snapshot.Head.Sequence)-after)
		if boundedLimit <= 0 {
			return nil
		}
		records, err = tx.Repositories.Events.List(ctx, id, valueobject.Sequence(after), int(boundedLimit))
		return err
	})
	if err != nil {
		return nil, err
	}
	events, err := productionEvents(records)
	if err != nil {
		return nil, err
	}
	return &chatmodel.ReadConversationRecoveryHistoryResponse{
		Head: productionPublicHead(query.PublicHead{
			ConversationID: snapshot.ID, Source: query.SourceAuthority, Scope: snapshot.Scope,
			AuthorityStation: snapshot.AuthorityStation, AuthorityEpoch: snapshot.AuthorityEpoch,
			Head: snapshot.Head, Status: snapshot.Status,
		}),
		Events: events,
	}, nil
}

func requireRecoveryHistoryMembership(
	snapshot aggregate.Snapshot,
	local valueobject.StationID,
	actor valueobject.PTID,
	home valueobject.StationID,
	federation valueobject.FederationID,
	authorityEpoch valueobject.AuthorityEpoch,
) error {
	if snapshot.AuthorityStation != local ||
		snapshot.Scope.FederationIDOrEmpty() != federation ||
		snapshot.AuthorityEpoch != authorityEpoch {
		return recoveryHistoryUnauthorized()
	}
	member, found := productionSnapshotMember(snapshot, actor)
	if !found || !member.Active() || member.HomeStation != home {
		return recoveryHistoryUnauthorized()
	}
	return nil
}

func recoveryHistoryUnauthorized() error {
	return conversationdomain.NewError(
		conversationdomain.ErrorCodeUnauthorized,
		"conversation.recovery_history", "membership", "does not authorize authority history",
	)
}
