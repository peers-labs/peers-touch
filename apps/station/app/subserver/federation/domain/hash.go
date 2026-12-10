package domain

import (
	"crypto/subtle"
	"fmt"

	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"github.com/peers-labs/peers-touch/station/frame/core/signedlog"
	"google.golang.org/protobuf/proto"
)

type HashService struct{}

func NewHashService() *HashService { return &HashService{} }

func (h *HashService) ComputePayloadHash(payload proto.Message) ([]byte, error) {
	data, err := signedlog.Canonical(payload)
	if err != nil {
		return nil, err
	}
	return signedlog.HashBytes(data), nil
}

func (h *HashService) ComputeEventHash(input *pb.EventHashInput) ([]byte, error) {
	data, err := signedlog.Canonical(input)
	if err != nil {
		return nil, err
	}
	return signedlog.HashBytes(data), nil
}

// ComputeEventPayloadHash accepts only the canonical typed payload selected by
// the event contract. Raw bytes must never be wrapped in another hash message.
func (h *HashService) ComputeEventPayloadHash(eventType pb.EventType, wire []byte) ([]byte, error) {
	payload, err := DecodePayload(eventType, wire)
	if err != nil {
		return nil, err
	}
	return h.ComputePayloadHash(payload)
}

// DecodePayload keeps the EventType-to-schema boundary with Federation, while
// signedlog owns the portable wire rules.
func DecodePayload(eventType pb.EventType, wire []byte) (proto.Message, error) {
	var payload proto.Message
	switch eventType {
	case pb.EventType_FEDERATION_CREATED:
		payload = &pb.FederationCreatedPayload{}
	case pb.EventType_STATION_INVITED:
		payload = &pb.StationInvitedPayload{}
	case pb.EventType_STATION_JOIN_REQUESTED:
		payload = &pb.StationJoinRequestedPayload{}
	case pb.EventType_STATION_JOIN_APPROVED:
		payload = &pb.StationJoinApprovedPayload{}
	case pb.EventType_STATION_LEFT:
		payload = &pb.StationLeftPayload{}
	case pb.EventType_STATION_SUSPENDED:
		payload = &pb.StationSuspendedPayload{}
	case pb.EventType_STATION_REMOVED:
		payload = &pb.StationRemovedPayload{}
	case pb.EventType_ADMIN_GRANTED:
		payload = &pb.AdminGrantedPayload{}
	case pb.EventType_ADMIN_REVOKED:
		payload = &pb.AdminRevokedPayload{}
	case pb.EventType_POLICY_UPDATED:
		payload = &pb.PolicyUpdatedPayload{}
	case pb.EventType_SEQUENCER_CHANGED:
		payload = &pb.SequencerChangedPayload{}
	case pb.EventType_STATION_KEY_ROTATED:
		payload = &pb.StationKeyRotatedPayload{}
	case pb.EventType_FEDERATION_ARCHIVED:
		payload = &pb.FederationArchivedPayload{}
	default:
		return nil, fmt.Errorf("federation_invalid_event_type: %d", eventType)
	}
	if err := signedlog.Decode(wire, payload); err != nil {
		return nil, fmt.Errorf("decode %s payload: %w", eventType, err)
	}
	return payload, nil
}

func (h *HashService) VerifyEventHash(event *pb.LedgerEvent, expectedPayloadHash []byte) (bool, error) {
	if event == nil {
		return false, fmt.Errorf("federation_event_required")
	}
	input := &pb.EventHashInput{
		FederationId:  event.FederationId,
		Seq:           event.Seq,
		PrevHash:      event.PrevHash,
		EventTypeName: event.EventType.String(),
		PayloadHash:   expectedPayloadHash,
	}
	computed, err := h.ComputeEventHash(input)
	if err != nil {
		return false, err
	}
	return subtle.ConstantTimeCompare(computed, event.EventHash) == 1, nil
}
