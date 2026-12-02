package bootstrap

import (
	"bytes"
	"crypto/sha256"
	"testing"
	"time"

	"github.com/libp2p/go-libp2p/core/peer"
	peerpb "github.com/peers-labs/peers-touch/station/frame/touch/model/peer"
	"google.golang.org/protobuf/proto"
)

func TestSignAccessEndpointBindsAuthorizedNode(t *testing.T) {
	fixture := newStationIdentityFixture(t)
	nodePeerID, err := peer.IDFromPrivateKey(fixture.nodeKey)
	if err != nil {
		t.Fatalf("derive node PeerID: %v", err)
	}
	challenge := bytes.Repeat(
		[]byte{0x42},
		peerpb.StationIdentityChallengeSize,
	)
	response, err := signAccessEndpoint(
		fixture.nodeKey,
		nodePeerID,
		fixture.authorization,
		"https://station.example:443",
		&peerpb.AccessEndpointRequest{
			Challenge:             challenge,
			ClientProtocolVersion: accessProtocolVersion,
		},
		fixture.now,
	)
	if err != nil {
		t.Fatalf("sign access endpoint: %v", err)
	}
	statement := &peerpb.AccessEndpointStatement{}
	if err := proto.Unmarshal(
		response.GetEndpointStatementBytes(),
		statement,
	); err != nil {
		t.Fatalf("decode endpoint statement: %v", err)
	}
	if statement.GetEndpointRole() !=
		peerpb.AccessEndpointRole_ACCESS_ENDPOINT_ROLE_DIRECT_STATION {
		t.Fatalf("unexpected endpoint role: %s", statement.GetEndpointRole())
	}
	if statement.GetEndpointPeerId() != nodePeerID.String() {
		t.Fatalf("endpoint PeerID = %s, want node %s", statement.GetEndpointPeerId(), nodePeerID)
	}
	if !bytes.Equal(statement.GetChallenge(), challenge) {
		t.Fatal("endpoint statement did not bind the client challenge")
	}
	authorization, err := peerpb.VerifyStationNodeAuthorization(
		response.GetNodeAuthorization(),
		fixture.now,
	)
	if err != nil {
		t.Fatalf("verify endpoint node authorization: %v", err)
	}
	if !bytes.Equal(
		statement.GetNodeAuthorizationDigest(),
		authorization.Digest[:],
	) {
		t.Fatal("endpoint statement did not bind its node authorization")
	}
	ok, err := fixture.nodeKey.GetPublic().Verify(
		append(
			[]byte(accessEndpointDomain),
			response.GetEndpointStatementBytes()...,
		),
		response.GetEndpointSignature(),
	)
	if err != nil || !ok {
		t.Fatalf("verify endpoint signature: ok=%v err=%v", ok, err)
	}
}

func TestAccessDisplayNameSignatureBindsExactDiscovery(t *testing.T) {
	fixture := newStationIdentityFixture(t)
	response := &peerpb.AccessEndpointResponse{EndpointStatementBytes: []byte("signed discovery")}
	signAccessDisplayName(response, fixture.nodeKey, "  家里的 Station  ")
	if response.GetStationDisplayName() != "家里的 Station" {
		t.Fatalf("display name = %q", response.GetStationDisplayName())
	}
	verify := func(statement []byte, name string) bool {
		digest := sha256.Sum256(statement)
		message := append([]byte(accessDisplayNameDomain), digest[:]...)
		valid, err := fixture.nodeKey.GetPublic().Verify(
			append(message, name...), response.GetStationDisplayNameSignature(),
		)
		return err == nil && valid
	}
	if !verify(response.GetEndpointStatementBytes(), response.GetStationDisplayName()) ||
		verify([]byte("another signed discovery"), response.GetStationDisplayName()) ||
		verify(response.GetEndpointStatementBytes(), "Another Station") {
		t.Fatal("Station name signature did not bind the exact discovery and name")
	}
}

func TestSignAccessEndpointRejectsGrantUnsupportedVersionAndWrongNode(
	t *testing.T,
) {
	fixture := newStationIdentityFixture(t)
	nodePeerID, err := peer.IDFromPrivateKey(fixture.nodeKey)
	if err != nil {
		t.Fatalf("derive node PeerID: %v", err)
	}
	challenge := bytes.Repeat(
		[]byte{0x21},
		peerpb.StationIdentityChallengeSize,
	)
	tests := []peerpb.AccessEndpointRequest{
		{
			Challenge:             challenge,
			ClientProtocolVersion: accessProtocolVersion + 1,
		},
		{
			Challenge:             challenge,
			ConnectionGrant:       []byte("private"),
			ClientProtocolVersion: accessProtocolVersion,
		},
		{
			Challenge:             challenge,
			ClientProtocolVersion: accessProtocolVersion,
			SourceProof:           &peerpb.AccessEndpointSourceProof{},
		},
	}
	for index := range tests {
		if _, err := signAccessEndpoint(
			fixture.nodeKey,
			nodePeerID,
			fixture.authorization,
			"https://station.example:443",
			&tests[index],
			fixture.now,
		); err == nil {
			t.Fatalf("case %d unexpectedly succeeded", index)
		}
	}
	if _, err := signAccessEndpoint(
		fixture.nodeKey,
		peer.ID("wrong-node"),
		fixture.authorization,
		"https://station.example:443",
		&peerpb.AccessEndpointRequest{
			Challenge:             challenge,
			ClientProtocolVersion: accessProtocolVersion,
		},
		fixture.now,
	); err == nil {
		t.Fatal("endpoint signer accepted a mismatched node PeerID")
	}
}

func TestStationRouteAndGrantBindRootNodeRelayAndTLS(t *testing.T) {
	fixture := newStationIdentityFixture(t)
	relayPeerID := "12D3KooWLpZy2EgZ6SC2pgJFHjM13j1ygz7DXCfm9HiPeNQZ1uaW"
	authorization, err := peerpb.VerifyStationNodeAuthorization(
		fixture.authorization,
		fixture.now,
	)
	if err != nil {
		t.Fatalf("verify node authorization: %v", err)
	}
	routeStatement := &peerpb.StationRouteStatement{
		StationPeerId:           authorization.Statement.GetStationPeerId(),
		RelayPeerId:             relayPeerID,
		RouteId:                 "route-1",
		RouteGeneration:         3,
		InnerTlsSpkiSha256:      bytes.Repeat([]byte{0x11}, sha256.Size),
		CapabilitiesDigest:      append([]byte(nil), authorization.Statement.GetCapabilitiesDigest()...),
		Visibility:              peerpb.StationRouteVisibility_STATION_ROUTE_VISIBILITY_GRANT_ONLY,
		IssuedAtUnixMs:          fixture.now.UnixMilli(),
		ExpiresAtUnixMs:         fixture.now.Add(peerpb.MaxRouteAttestationLifetime).UnixMilli(),
		NodePeerId:              authorization.Statement.GetNodePeerId(),
		NodeAuthorizationDigest: authorization.Digest[:],
		Kind:                    peerpb.StationRouteKind_STATION_ROUTE_KIND_CIRCUIT,
		Addresses:               []string{"/ip4/127.0.0.1/tcp/4001/p2p/" + relayPeerID + "/p2p-circuit/p2p/" + authorization.Statement.GetNodePeerId()},
	}
	route, err := peerpb.SignStationRouteAttestation(
		fixture.nodeKey,
		fixture.authorization,
		routeStatement,
		fixture.now,
	)
	if err != nil {
		t.Fatalf("sign route attestation: %v", err)
	}
	verifiedRoute, err := peerpb.VerifyStationRouteAttestation(
		route,
		relayPeerID,
		fixture.now,
	)
	if err != nil {
		t.Fatalf("verify route attestation: %v", err)
	}
	if verifiedRoute.Statement.GetStationPeerId() ==
		verifiedRoute.Statement.GetNodePeerId() {
		t.Fatal("route collapsed logical Station and node identity")
	}
	relativeRoute := proto.Clone(routeStatement).(*peerpb.StationRouteStatement)
	relativeRoute.Addresses = []string{
		"/p2p/" + relayPeerID + "/p2p-circuit/p2p/" +
			authorization.Statement.GetNodePeerId(),
	}
	if _, err := peerpb.SignStationRouteAttestation(
		fixture.nodeKey,
		fixture.authorization,
		relativeRoute,
		fixture.now,
	); err == nil {
		t.Fatal("route without a Relay dial prefix was signed")
	}

	grantStatement := &peerpb.StationConnectionGrantStatement{
		GrantId:                 "grant-1",
		StationPeerId:           authorization.Statement.GetStationPeerId(),
		RelayPeerId:             relayPeerID,
		RouteId:                 "route-1",
		RouteGeneration:         3,
		MaxUses:                 1,
		IssuedAtUnixMs:          fixture.now.UnixMilli(),
		ExpiresAtUnixMs:         fixture.now.Add(time.Minute).UnixMilli(),
		NodePeerId:              authorization.Statement.GetNodePeerId(),
		NodeAuthorizationDigest: authorization.Digest[:],
	}
	grant, err := peerpb.SignStationConnectionGrant(
		fixture.nodeKey,
		fixture.authorization,
		grantStatement,
		fixture.now,
	)
	if err != nil {
		t.Fatalf("sign connection grant: %v", err)
	}
	if _, err := peerpb.VerifyStationConnectionGrant(
		grant,
		fixture.now,
	); err != nil {
		t.Fatalf("verify connection grant: %v", err)
	}
}

func TestStationRouteRejectsRelaySPKIAndAuthorizationSubstitution(
	t *testing.T,
) {
	fixture := newStationIdentityFixture(t)
	relayPeerID := "12D3KooWLpZy2EgZ6SC2pgJFHjM13j1ygz7DXCfm9HiPeNQZ1uaW"
	authorization, err := peerpb.VerifyStationNodeAuthorization(
		fixture.authorization,
		fixture.now,
	)
	if err != nil {
		t.Fatalf("verify node authorization: %v", err)
	}
	statement := &peerpb.StationRouteStatement{
		StationPeerId:           authorization.Statement.GetStationPeerId(),
		RelayPeerId:             relayPeerID,
		RouteId:                 "route-1",
		RouteGeneration:         1,
		InnerTlsSpkiSha256:      bytes.Repeat([]byte{1}, sha256.Size),
		CapabilitiesDigest:      append([]byte(nil), authorization.Statement.GetCapabilitiesDigest()...),
		Visibility:              peerpb.StationRouteVisibility_STATION_ROUTE_VISIBILITY_PUBLIC,
		IssuedAtUnixMs:          fixture.now.UnixMilli(),
		ExpiresAtUnixMs:         fixture.now.Add(time.Minute).UnixMilli(),
		NodePeerId:              authorization.Statement.GetNodePeerId(),
		NodeAuthorizationDigest: authorization.Digest[:],
		Kind:                    peerpb.StationRouteKind_STATION_ROUTE_KIND_CIRCUIT,
		Addresses:               []string{"/ip4/127.0.0.1/tcp/4001/p2p/" + relayPeerID + "/p2p-circuit/p2p/" + authorization.Statement.GetNodePeerId()},
	}
	route, err := peerpb.SignStationRouteAttestation(
		fixture.nodeKey,
		fixture.authorization,
		statement,
		fixture.now,
	)
	if err != nil {
		t.Fatalf("sign route: %v", err)
	}
	if _, err := peerpb.VerifyStationRouteAttestation(
		route,
		"other-relay",
		fixture.now,
	); err == nil {
		t.Fatal("route was accepted for another Relay")
	}

	tamperedStatement := proto.Clone(statement).(*peerpb.StationRouteStatement)
	tamperedStatement.InnerTlsSpkiSha256[0] ^= 0xff
	route.StatementBytes, _ = proto.MarshalOptions{Deterministic: true}.
		Marshal(tamperedStatement)
	if _, err := peerpb.VerifyStationRouteAttestation(
		route,
		relayPeerID,
		fixture.now,
	); err == nil {
		t.Fatal("route with substituted TLS SPKI was accepted")
	}

	other := newStationIdentityFixture(t)
	route.NodeAuthorization = other.authorization
	if _, err := peerpb.VerifyStationRouteAttestation(
		route,
		relayPeerID,
		fixture.now,
	); err == nil {
		t.Fatal("route with substituted node authorization was accepted")
	}
}
