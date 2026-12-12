package application

import (
	"crypto/rand"
	"crypto/sha256"
	"testing"
	"time"

	"github.com/libp2p/go-libp2p/core/crypto"
	"github.com/libp2p/go-libp2p/core/peer"
	link "github.com/peers-labs/peers-touch/station/app/subserver/device_link/domain"
	peerpb "github.com/peers-labs/peers-touch/station/frame/touch/model/peer"
	"github.com/stretchr/testify/require"
)

// TestBootstrapReferenceCarriesEndpointSPKIAndKeepsCompactBudget proves the
// server-populated EndpointTlsTrust reaches the DeviceLinkLocator and that the
// pin does not push the secret-bearing compact reference past the QR budget.
func TestBootstrapReferenceCarriesEndpointSPKIAndKeepsCompactBudget(t *testing.T) {
	_, rootPublicKey, err := crypto.GenerateEd25519Key(rand.Reader)
	require.NoError(t, err)
	rootPublicKeyBytes, err := crypto.MarshalPublicKey(rootPublicKey)
	require.NoError(t, err)
	stationID, err := peer.IDFromPublicKey(rootPublicKey)
	require.NoError(t, err)

	now := time.Now().UTC()
	expires := now.Add(time.Hour)
	spki := sha256.Sum256([]byte("edge-leaf-spki-material"))
	material := &peerpb.PublicEndpointConnectionMaterial{
		SchemaVersion:                peerpb.PublicConnectionMaterialSchemaVersion,
		CanonicalDiscoveryOrigin:     "https://station.example.test",
		ExpectedEndpointRole:         peerpb.AccessEndpointRole_ACCESS_ENDPOINT_ROLE_DIRECT_STATION,
		ExpectedEndpointIdentity:     stationID.String(),
		ExpectedStationRootPublicKey: rootPublicKeyBytes,
		EndpointTlsTrust: &peerpb.EndpointTlsTrust{Trust: &peerpb.EndpointTlsTrust_LeafSpkiSha256{
			LeafSpkiSha256: spki[:],
		}},
		IssuedAtUnixMs:  now.UnixMilli(),
		ExpiresAtUnixMs: expires.UnixMilli(),
	}
	bundle := &link.NetworkBundle{
		StationPeerID: stationID.String(),
		Root:          rootPublicKeyBytes,
		Retrieval:     material,
	}

	locator, err := bootstrapReference(bundle, make([]byte, 32), now, expires)
	require.NoError(t, err)
	require.Equal(t, spki[:], locator.GetEndpointTlsTrust().GetLeafSpkiSha256())

	// buildOffer measures the reference after attaching the 32-byte bootstrap
	// capability, so the budget check must include that field.
	locator.BootstrapSecret = make([]byte, 32)
	raw, err := link.Encode(locator)
	require.NoError(t, err)
	t.Logf("SPKI-bearing compact reference size: %d bytes (limit %d)", len(raw), link.MaxCompactReferenceBytes)
	require.LessOrEqual(t, len(raw), link.MaxCompactReferenceBytes,
		"SPKI-bearing compact reference is %d bytes", len(raw))
}
