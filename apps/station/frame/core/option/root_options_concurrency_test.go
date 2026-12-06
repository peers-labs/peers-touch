package option

import (
	"context"
	"sync"
	"testing"
)

func TestRootOptionsConcurrentReadRetainsOriginalContext(t *testing.T) {
	ctxLock.Lock()
	previousRoot, previousContext := rootOpts, runtimeCtx
	ctxLock.Unlock()
	t.Cleanup(func() {
		ctxLock.Lock()
		rootOpts, runtimeCtx = previousRoot, previousContext
		ctxLock.Unlock()
	})
	want := &Options{}
	WithRootCtx(context.Background())(want)
	var readers sync.WaitGroup
	for range 8 {
		readers.Add(1)
		go func() {
			defer readers.Done()
			for range 128 {
				if got := GetOptions(); got != want || got.Ctx() != want.Ctx() {
					t.Error("root option read replaced the published context")
				}
			}
		}()
	}
	readers.Wait()
	type publicKey struct{}
	got := GetOptions(func(options *Options) {
		options.AppendCtx(publicKey{}, "public-context")
	})
	if got != want || got.Ctx().Value(publicKey{}) != "public-context" {
		t.Fatal("read locking prevented the original option callback")
	}
}
