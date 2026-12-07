package service

import (
	"fmt"
	"sync"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

func TestEventStreamConcurrentUnsubscribePreservesRecipients(t *testing.T) {
	const iterations, readers = 512, 4
	newStream := func(id string) *EventStream {
		return &EventStream{ID: id, AgentID: "public-event-agent",
			events: make(chan domain.DomainEvent, 2*iterations*readers+1),
			done:   make(chan struct{})}
	}
	first, middle, last := newStream("first"), newStream("middle"), newStream("last")
	svc := &EventStreamService{streams: map[string][]*EventStream{
		"public-event-agent": {first, middle, last},
	}}
	event := domain.DomainEvent{
		EventType: "public-fixture",
		Metadata:  map[string]string{"agent_id": "public-event-agent"},
	}
	start := make(chan struct{})
	var group sync.WaitGroup
	for reader := range readers {
		group.Add(1)
		go func() {
			defer group.Done()
			<-start
			for iteration := range iterations {
				current := event
				current.EventID = fmt.Sprintf("reader-%d-event-%d", reader, iteration)
				svc.dispatch(current)
			}
		}()
	}
	group.Add(1)
	go func() {
		defer group.Done()
		<-start
		for range iterations {
			svc.mu.Lock()
			svc.streams["public-event-agent"] = []*EventStream{first, middle, last}
			svc.mu.Unlock()
			svc.unsubscribe("public-event-agent", middle)
		}
	}()
	close(start)
	group.Wait()
	first.Close()
	middle.Close()
	last.Close()
	for _, stream := range []*EventStream{first, last} {
		deliveries := make(map[string]int)
		for len(stream.events) > 0 {
			deliveries[(<-stream.events).EventID]++
		}
		if len(deliveries) != iterations*readers {
			t.Fatalf("%s lost events: got %d, want %d", stream.ID,
				len(deliveries), iterations*readers)
		}
		for _, count := range deliveries {
			if count != 1 {
				t.Fatalf("%s received one event %d times", stream.ID, count)
			}
		}
	}
	middleDeliveries := make(map[string]int)
	for len(middle.events) > 0 {
		middleDeliveries[(<-middle.events).EventID]++
	}
	for _, count := range middleDeliveries {
		if count != 1 {
			t.Fatalf("removed subscriber received one event %d times", count)
		}
	}
}

func TestEventStreamUnsubscribeRetainsPublishedList(t *testing.T) {
	first := &EventStream{ID: "first", done: make(chan struct{})}
	removed := &EventStream{ID: "removed", done: make(chan struct{})}
	last := &EventStream{ID: "last", done: make(chan struct{})}
	svc := &EventStreamService{streams: map[string][]*EventStream{
		"public-event-agent": {first, removed, last},
	}}
	published := svc.streams["public-event-agent"]
	svc.unsubscribe("public-event-agent", removed)
	if len(published) != 3 || published[0] != first ||
		published[1] != removed || published[2] != last {
		t.Fatal("unsubscribe changed a list already held by a dispatcher")
	}
	current := svc.streams["public-event-agent"]
	if len(current) != 2 || current[0] != first || current[1] != last {
		t.Fatal("unsubscribe changed the remaining recipient order")
	}
	select {
	case <-removed.Done():
	default:
		t.Fatal("removed subscription remained open")
	}
	svc.unsubscribe("public-event-agent", first)
	svc.unsubscribe("public-event-agent", last)
	if _, exists := svc.streams["public-event-agent"]; exists {
		t.Fatal("empty agent retained a published subscription list")
	}
}
