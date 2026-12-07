package native

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	libp2p "github.com/libp2p/go-libp2p"
	dht "github.com/libp2p/go-libp2p-kad-dht"
	"github.com/libp2p/go-libp2p/core/host"
	"github.com/libp2p/go-libp2p/core/peer"
	"github.com/stretchr/testify/require"
	"go.uber.org/goleak"

	"github.com/peers-labs/peers-touch/station/frame/core/registry"
)

func TestMain(m *testing.M) {
	goleak.VerifyTestMain(m)
}

func TestConnectActiveBootstraps_DoesNotStartWorkers(t *testing.T) {
	baseline := goleak.IgnoreCurrent()
	defer goleak.VerifyNone(t, baseline)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r := &nativeRegistry{
		bootstrapActive: make(map[peer.ID]*bootstrapNode),
	}
	for i := 0; i < 32; i++ {
		r.connectActiveBootstraps(ctx)
	}
	// Check before cancellation: cancelling first would hide the original bug,
	// because all of the duplicated workers would exit with the same context.
	goleak.VerifyNone(t, baseline)
}

type bootstrapCountingHost struct {
	host.Host
	idCalls atomic.Int64
}

func (h *bootstrapCountingHost) ID() peer.ID {
	h.idCalls.Add(1)

	return h.Host.ID()
}

func TestBootstrap_WorkersRemainBoundedAndExit(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	h, err := libp2p.New(libp2p.ListenAddrStrings("/ip4/127.0.0.1/tcp/0"))
	require.NoError(t, err)
	kad, err := dht.New(ctx, h, dht.Mode(dht.ModeServer), dht.ProtocolPrefix(networkID))
	if err != nil {
		_ = h.Close()
		t.Fatal(err)
	}
	// The borrowed libp2p host and DHT have their own running workers.
	beforeBootstrap := goleak.IgnoreCurrent()
	countingHost := &bootstrapCountingHost{Host: h}
	r := &nativeRegistry{
		host:             countingHost,
		dht:              kad,
		options:          &registry.Options{ConnectTimeout: time.Second},
		extOpts:          &options{bootstrapRefreshInterval: 5 * time.Millisecond},
		bootstrapActive:  make(map[peer.ID]*bootstrapNode),
		bootstrapBackoff: make(map[peer.ID]*bootstrapNode),
		mdnsStats:        &mdnsDiscoveryStats{},
	}
	done := make(chan struct{})
	t.Cleanup(func() {
		cancel()
		require.Eventually(t, func() bool {
			select {
			case <-done:
				return true
			default:
				return false
			}
		}, 3*time.Second, time.Millisecond, "bootstrap owner must exit")
		require.NoError(t, kad.Close())
		require.NoError(t, h.Close())
		goleak.VerifyNone(t, beforeBootstrap)
	})
	go func() {
		r.bootstrap(ctx)
		close(done)
	}()
	require.Eventually(t, func() bool {
		return countingHost.idCalls.Load() >= 8
	}, 3*time.Second, time.Millisecond, "initial bootstrap refreshes must run")
	steadyState := goleak.IgnoreCurrent()
	start := countingHost.idCalls.Load()
	require.Eventually(t, func() bool {
		return countingHost.idCalls.Load() >= start+50
	}, 3*time.Second, time.Millisecond, "bootstrap must continue refreshing")
	// Routing refreshes are bounded one-shot work (30 seconds maximum).
	// Ignore those only while the registry is running; cleanup above checks
	// all workers added by bootstrap, without this function exclusion.
	goleak.VerifyNone(t, steadyState, goleak.IgnoreAnyFunction(
		"github.com/peers-labs/peers-touch/station/frame/core/plugin/native/registry.(*nativeRegistry).refreshRoutingTable",
	))
}
