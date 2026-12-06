package turn

import (
	"context"
	"net"
	"sync"
	"testing"

	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

func TestTURNStopConcurrentReleasesListenersOnce(t *testing.T) {
	ctx := context.Background()
	sub := &SubServer{opts: &Options{
		Port: 0, Realm: "turn-lifecycle-test", PublicIP: "127.0.0.1",
	}}
	if err := sub.Init(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sub.Stop(ctx) })
	udpAddress := sub.udpConn.LocalAddr().String()
	tcpAddress := sub.tcpLis.Addr().String()
	if err := sub.Start(ctx); err != nil {
		t.Fatal(err)
	}

	var callers sync.WaitGroup
	for range 16 {
		callers.Add(1)
		go func() {
			defer callers.Done()
			if err := sub.Stop(ctx); err != nil {
				t.Errorf("concurrent Stop returned a duplicate-close error: %v", err)
			}
		}()
	}
	callers.Wait()
	if got := sub.Status(); got != server.StatusStopped {
		t.Fatalf("status after all Stop calls = %s", got)
	}
	udp, err := net.ListenPacket("udp4", udpAddress)
	if err != nil {
		t.Fatalf("TURN retained UDP listener: %v", err)
	}
	_ = udp.Close()
	tcp, err := net.Listen("tcp4", tcpAddress)
	if err != nil {
		t.Fatalf("TURN retained TCP listener: %v", err)
	}
	_ = tcp.Close()
}

func TestTURNStopBeforeInitIsSafe(t *testing.T) {
	sub := &SubServer{}
	if err := sub.Stop(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := sub.Status(); got != server.StatusStopped {
		t.Fatalf("uninitialized Stop status = %s", got)
	}
}

func TestTURNConcurrentStartStopCannotReactivate(t *testing.T) {
	ctx := context.Background()
	sub := &SubServer{opts: &Options{
		Port: 0, Realm: "turn-lifecycle-test", PublicIP: "127.0.0.1",
	}}
	if err := sub.Init(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sub.Stop(ctx) })
	var callers sync.WaitGroup
	for range 16 {
		callers.Add(2)
		go func() {
			defer callers.Done()
			_ = sub.Start(ctx)
			_ = sub.Status()
			_ = sub.Address()
		}()
		go func() {
			defer callers.Done()
			if err := sub.Stop(ctx); err != nil {
				t.Errorf("Stop: %v", err)
			}
		}()
	}
	callers.Wait()
	if err := sub.Start(ctx); err == nil {
		t.Fatal("Start reactivated a stopped TURN server")
	}
	if got := sub.Status(); got != server.StatusStopped {
		t.Fatalf("concurrent lifecycle final status = %s", got)
	}
}
