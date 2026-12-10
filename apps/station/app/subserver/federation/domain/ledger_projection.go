package domain

import (
	"bytes"
	"crypto/ed25519"
	"fmt"

	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"google.golang.org/protobuf/proto"
)

func (l *VerifiedLedger) applyPayload(event *pb.LedgerEvent, payload proto.Message) error {
	switch p := payload.(type) {
	case *pb.FederationCreatedPayload:
		l.Genesis = p
		l.Authority = LedgerAuthority{
			StationPeerID: p.SequencerStationPeerId, StationPublicKey: p.CreatorStationPublicKey,
			ActorPTID: p.CreatorActorPtid, ActorHandle: p.CreatorActorFederatedHandle,
			ActorPublicKey: p.CreatorActorSigningPublicKey,
		}
		l.State.PolicyType = p.PolicyType
		l.Memberships[p.CreatorStationPeerId] = &MembershipRecord{
			FederationID: event.FederationId, StationPeerID: p.CreatorStationPeerId,
			StationName: p.CreatorStationName, StationURL: p.CreatorStationUrl,
			Role: "founder", Status: "active", ApprovedByEventID: event.EventId,
		}
		l.State.ActiveMemberStations = append(l.State.ActiveMemberStations, p.CreatorStationPeerId)
		l.setActorRole(event, l.Authority.ActorPTID, l.Authority.ActorHandle, l.Authority.StationPeerID, "federation_owner")
	case *pb.StationJoinApprovedPayload:
		if p.ApprovedStationPeerId == "" || p.ApprovedStationName == "" ||
			p.ApprovedStationUrl == "" || !l.isSigner(p.ApprovedByActorPtid, p.ApprovedByActorFederatedHandle) {
			return fmt.Errorf("invalid Station admission")
		}
		if member := l.Memberships[p.ApprovedStationPeerId]; member != nil && member.Status == "active" {
			return fmt.Errorf("Station is already active")
		}
		if p.Role != "member_station" {
			return fmt.Errorf("unsupported Station admission role")
		}
		l.Memberships[p.ApprovedStationPeerId] = &MembershipRecord{
			FederationID: event.FederationId, StationPeerID: p.ApprovedStationPeerId,
			StationName: p.ApprovedStationName, StationURL: p.ApprovedStationUrl,
			Role: p.Role, Status: "active", ApprovedByEventID: event.EventId,
		}
		l.State.ActiveMemberStations = append(l.State.ActiveMemberStations, p.ApprovedStationPeerId)
	case *pb.StationLeftPayload:
		if err := l.deactivate(p.LeavingStationPeerId, "left"); err != nil {
			return err
		}
	case *pb.StationSuspendedPayload:
		if !l.isSigner(p.SuspendedByActorPtid, p.SuspendedByActorFederatedHandle) {
			return fmt.Errorf("invalid suspension Actor")
		}
		if err := l.deactivate(p.TargetStationPeerId, "suspended"); err != nil {
			return err
		}
	case *pb.StationRemovedPayload:
		if !l.isSigner(p.RemovedByActorPtid, p.RemovedByActorFederatedHandle) {
			return fmt.Errorf("invalid removal Actor")
		}
		if err := l.deactivate(p.TargetStationPeerId, "removed"); err != nil {
			return err
		}
	case *pb.SequencerChangedPayload:
		if p.OldSequencerStationPeerId != l.Authority.StationPeerID ||
			p.NewSequencerStationPeerId == p.OldSequencerStationPeerId ||
			!l.isSigner(p.InitiatedByActorPtid, p.InitiatedByActorFederatedHandle) ||
			p.NewActorPtid == "" ||
			len(p.NewSequencerStationPublicKey) != ed25519.PublicKeySize ||
			len(p.NewActorSigningPublicKey) != ed25519.PublicKeySize {
			return fmt.Errorf("invalid Sequencer trust transfer")
		}
		member := l.Memberships[p.NewSequencerStationPeerId]
		if member == nil || member.Status != "active" {
			return fmt.Errorf("successor Station is not an active member")
		}
		l.Authority = LedgerAuthority{
			StationPeerID: p.NewSequencerStationPeerId, StationPublicKey: p.NewSequencerStationPublicKey,
			ActorPTID: p.NewActorPtid, ActorHandle: p.NewActorFederatedHandle,
			ActorPublicKey: p.NewActorSigningPublicKey,
		}
		l.setActorRole(event, event.ActorPtid, event.ActorFederatedHandle, event.StationPeerId, "federation_member")
		l.setActorRole(event, p.NewActorPtid, p.NewActorFederatedHandle, p.NewSequencerStationPeerId, "federation_owner")
	case *pb.StationKeyRotatedPayload:
		if p.StationPeerId != l.Authority.StationPeerID ||
			!bytes.Equal(p.OldPublicKey, l.Authority.StationPublicKey) ||
			len(p.NewPublicKey) != ed25519.PublicKeySize ||
			bytes.Equal(p.OldPublicKey, p.NewPublicKey) ||
			p.NewKeyValidFromSeq != event.Seq+1 {
			return fmt.Errorf("invalid Station key rotation")
		}
		l.Authority.StationPublicKey = p.NewPublicKey
	case *pb.FederationArchivedPayload:
		if !l.isSigner(p.ArchivedByActorPtid, p.ArchivedByActorFederatedHandle) {
			return fmt.Errorf("invalid archive Actor")
		}
		l.State.Status = "archived"
	case *pb.PolicyUpdatedPayload:
		if p.OldPolicyType != l.State.PolicyType || p.NewPolicyType != "single_admin" ||
			len(p.PolicyParamsBytes) != 0 ||
			!l.isSigner(p.UpdatedByActorPtid, p.UpdatedByActorFederatedHandle) {
			return fmt.Errorf("unsupported Federation policy transition")
		}
	case *pb.StationInvitedPayload:
		if p.TargetStationPeerId == "" || !l.isSigner(p.InvitedByActorPtid, p.InvitedByActorFederatedHandle) {
			return fmt.Errorf("invalid Station invitation")
		}
	case *pb.StationJoinRequestedPayload:
		if p.RequestingStationPeerId == "" || p.RequestingActorPtid == "" {
			return fmt.Errorf("invalid Station join request")
		}
	case *pb.AdminGrantedPayload:
		member := l.Memberships[p.TargetStationPeerId]
		if p.TargetActorPtid == "" || p.TargetActorPtid == l.Authority.ActorPTID ||
			member == nil || member.Status != "active" || p.Role != "federation_admin" ||
			!l.isSigner(p.GrantedByActorPtid, p.GrantedByActorFederatedHandle) {
			return fmt.Errorf("invalid admin grant")
		}
		l.setActorRole(event, p.TargetActorPtid, p.TargetActorFederatedHandle, p.TargetStationPeerId, p.Role)
	case *pb.AdminRevokedPayload:
		if p.TargetActorPtid == "" || p.TargetActorPtid == l.Authority.ActorPTID ||
			p.RevokedRole != "federation_admin" ||
			!l.isSigner(p.RevokedByActorPtid, p.RevokedByActorFederatedHandle) {
			return fmt.Errorf("invalid admin revocation")
		}
		delete(l.ActorRoles, p.TargetActorPtid)
	default:
		return fmt.Errorf("unsupported Federation payload")
	}
	l.State.SequencerStationPeerID = l.Authority.StationPeerID
	return nil
}

func (l *VerifiedLedger) setActorRole(event *pb.LedgerEvent, actorPTID, handle, stationPeerID, role string) {
	l.ActorRoles[actorPTID] = &ActorRoleRecord{
		FederationID: event.FederationId, ActorPTID: actorPTID,
		ActorFederatedHandle: handle, StationPeerID: stationPeerID,
		Role: role, GrantedByEventID: event.EventId,
	}
}

func (l *VerifiedLedger) isSigner(ptid, handle string) bool {
	return ptid == l.Authority.ActorPTID && handle == l.Authority.ActorHandle
}

func (l *VerifiedLedger) deactivate(peerID, status string) error {
	member := l.Memberships[peerID]
	if member == nil || member.Status != "active" || peerID == l.Authority.StationPeerID {
		return fmt.Errorf("cannot deactivate unknown, inactive or current Sequencer Station")
	}
	member.Status = status
	stations := make([]string, 0, len(l.State.ActiveMemberStations))
	for _, station := range l.State.ActiveMemberStations {
		if station != peerID {
			stations = append(stations, station)
		}
	}
	l.State.ActiveMemberStations = stations
	return nil
}
