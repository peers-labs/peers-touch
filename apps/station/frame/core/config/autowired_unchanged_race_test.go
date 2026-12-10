package config

import (
	"context"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"testing"

	"github.com/peers-labs/peers-touch/station/frame/core/option"
	configstore "github.com/peers-labs/peers-touch/station/frame/core/pkg/config"
	"github.com/peers-labs/peers-touch/station/frame/core/pkg/config/source/memory"
)

type autowiredPublicProvider struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type autowiredPublicOptions struct {
	Name      string                             `pconf:"name"`
	Enabled   bool                               `pconf:"enabled"`
	Port      int                                `pconf:"port"`
	URLs      []string                           `pconf:"urls"`
	Providers []autowiredPublicProvider          `pconf:"providers"`
	Labels    map[string]autowiredPublicProvider `pconf:"labels"`
}

func publicAutowiredConfig(t *testing.T, body string) configstore.Config {
	t.Helper()
	store, err := configstore.NewConfig(configstore.Watch(false))
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Load(memory.NewSource(
		option.WithRootCtx(context.Background()), memory.WithYAML([]byte(body)),
	)); err != nil {
		_ = store.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return store
}

func TestAutowiredUnchangedRefreshDoesNotRewritePublishedOptions(t *testing.T) {
	original := _sugar
	t.Cleanup(func() { _sugar = original })
	_sugar = &stackConfig{config: publicAutowiredConfig(t, `
name: public-provider
enabled: true
port: 18080
urls: [public-first, public-second]
providers: [{id: public, name: Public provider}]
labels: {public: {id: public, name: Public provider}}
`)}
	var options autowiredPublicOptions
	bindAutowiredValue(context.Background(), reflect.ValueOf(&options))
	if options.Name != "public-provider" || len(options.Providers) != 1 ||
		len(options.URLs) != 2 || len(options.Labels) != 1 {
		t.Fatalf("initial public configuration was not bound: %#v", options)
	}
	stop := make(chan struct{})
	started := make(chan struct{})
	var readers sync.WaitGroup
	readers.Add(1)
	go func() {
		defer readers.Done()
		close(started)
		for {
			select {
			case <-stop:
				return
			default:
			}
			view := options
			if view.Name != "public-provider" || !view.Enabled || view.Port != 18080 ||
				len(view.URLs) != 2 || view.URLs[0] != "public-first" ||
				len(view.Providers) != 1 || view.Providers[0].ID != "public" ||
				view.Labels["public"].ID != "public" {
				t.Error("unchanged refresh corrupted the published public configuration")
				return
			}
			runtime.Gosched()
		}
	}()
	<-started
	for range 256 {
		bindAutowiredValue(context.Background(), reflect.ValueOf(&options))
		runtime.Gosched()
	}
	close(stop)
	readers.Wait()
}

func TestAutowiredChangedValuesStillApply(t *testing.T) {
	original := _sugar
	t.Cleanup(func() { _sugar = original })
	body := `
name: public-provider
enabled: true
port: 18080
urls: [public-first, public-second]
providers: [{id: public, name: Public provider}]
labels: {public: {id: public, name: Public provider}}
`
	_sugar = &stackConfig{config: publicAutowiredConfig(t, body)}
	var options autowiredPublicOptions
	bindAutowiredValue(context.Background(), reflect.ValueOf(&options))
	previous := options
	changed := strings.NewReplacer("public", "changed", "true", "false", "18080", "18081").Replace(body)
	_sugar = &stackConfig{config: publicAutowiredConfig(t, changed)}
	bindAutowiredValue(context.Background(), reflect.ValueOf(&options))
	if options.Name != "changed-provider" || options.Enabled || options.Port != 18081 ||
		options.URLs[0] != "changed-first" ||
		options.Providers[0].ID != "changed" || options.Labels["changed"].ID != "changed" {
		t.Fatal("changed configuration did not apply")
	}
	if previous.URLs[0] != "public-first" || previous.Providers[0].ID != "public" ||
		previous.Labels["public"].ID != "public" {
		t.Fatal("changed configuration mutated a retained previous value")
	}
}
