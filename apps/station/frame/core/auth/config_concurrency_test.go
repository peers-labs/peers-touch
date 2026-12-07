package auth

import (
	"sync"
	"testing"
)

func TestAuthConfigConcurrentDefaultsReturnOneSnapshot(t *testing.T) {
	previous := cfg
	t.Cleanup(func() { Init(previous) })
	t.Setenv("PEERS_AUTH_SECRET", "public-test-secret")
	t.Setenv("PEERS_AUTH_PREVIOUS_SECRET", "")
	Init(Config{})
	var readers sync.WaitGroup
	for range 8 {
		readers.Add(1)
		go func() {
			defer readers.Done()
			for range 128 {
				got := Get()
				if got.Secret != "public-test-secret" || got.PreviousSecret != "" ||
					got.AccessTTL != defaultAccessTTL {
					t.Error("configuration defaults returned an inconsistent snapshot")
				}
			}
		}()
	}
	readers.Wait()
}
