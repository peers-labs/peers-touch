package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
)

func TestEnrollmentGateSuccessOnce(t *testing.T) {
	g := newEnrollmentGate()
	claim := &providerplugin.EnrollmentClaim{TokenID: "t_1", InstallationID: "i", PluginID: "p", Version: "v"}
	g.succeed(claim)
	g.succeed(&providerplugin.EnrollmentClaim{TokenID: "t_2"}) // must be ignored
	got, err := g.wait(context.Background(), time.Second)
	if err != nil || got.TokenID != "t_1" {
		t.Fatalf("got %+v err=%v", got, err)
	}
}

func TestEnrollmentGateFailure(t *testing.T) {
	g := newEnrollmentGate()
	want := &providerplugin.EnrollmentError{Kind: providerplugin.EnrollmentRevoked}
	g.fail(want)
	_, err := g.wait(context.Background(), time.Second)
	if err != want {
		t.Fatalf("want %v got %v", want, err)
	}
}

func TestEnrollmentGateTimeout(t *testing.T) {
	g := newEnrollmentGate()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	start := time.Now()
	_, err := g.wait(ctx, 30*time.Millisecond)
	if err == nil {
		t.Fatal("expected timeout error")
	}
	if time.Since(start) > 500*time.Millisecond {
		t.Fatal("wait did not honor timeout")
	}
}
