package domain

import (
	"bytes"
	"crypto/ed25519"
	"encoding/hex"
	"encoding/json"
	"os"
	"testing"

	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"github.com/peers-labs/peers-touch/station/frame/core/signedlog"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func TestCanonicalConformance(t *testing.T) {
	data, err := os.ReadFile("../../../../../../model/conformance/federation/vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		SeedHex      string `json:"seedHex"`
		PublicKeyHex string `json:"publicKeyHex"`
		Vectors      []struct {
			Name         string
			Type         string
			JSON         json.RawMessage `json:"json"`
			WireHex      string          `json:"wireHex"`
			SHA256       string          `json:"sha256"`
			SignatureHex string          `json:"signatureHex"`
		}
	}
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	decodeHex := func(value string) []byte {
		t.Helper()
		decoded, err := hex.DecodeString(value)
		if err != nil {
			t.Fatal(err)
		}
		return decoded
	}
	seed := decodeHex(fixture.SeedHex)
	privateKey := ed25519.NewKeyFromSeed(seed)
	publicKey := ed25519.PublicKey(decodeHex(fixture.PublicKeyHex))
	signatures := NewSignatureService()
	for _, vector := range fixture.Vectors {
		t.Run(vector.Name, func(t *testing.T) {
			var message proto.Message
			switch vector.Type {
			case "EventHashInput":
				message = &pb.EventHashInput{}
			case "ActorSignatureInput":
				message = &pb.ActorSignatureInput{}
			case "StationSignatureInput":
				message = &pb.StationSignatureInput{}
			case "SequencerSignatureInput":
				message = &pb.SequencerSignatureInput{}
			case "StationLeftPayload":
				message = &pb.StationLeftPayload{}
			case "SequencerChangedPayload":
				message = &pb.SequencerChangedPayload{}
			default:
				t.Fatalf("unknown fixture schema: %s", vector.Type)
			}
			if err := protojson.Unmarshal(vector.JSON, message); err != nil {
				t.Fatal(err)
			}
			wire, err := signedlog.Canonical(message)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(wire, decodeHex(vector.WireHex)) {
				t.Fatalf("canonical wire = %x, want %s", wire, vector.WireHex)
			}
			hash, err := NewHashService().ComputePayloadHash(message)
			if err != nil || hex.EncodeToString(hash) != vector.SHA256 {
				t.Fatalf("hash = %x, error = %v", hash, err)
			}
			signature := decodeHex(vector.SignatureHex)
			if !signedlog.VerifyBytes(publicKey, wire, signature) {
				t.Fatal("independent signature failed verification")
			}
			var actual []byte
			switch input := message.(type) {
			case *pb.ActorSignatureInput:
				actual, err = signatures.SignActor(privateKey, input)
				if err == nil {
					err = signatures.VerifyActor(publicKey, input, signature)
				}
			case *pb.StationSignatureInput:
				actual, err = signatures.SignStation(privateKey, input)
				if err == nil {
					err = signatures.VerifyStation(publicKey, input, signature)
				}
			case *pb.SequencerSignatureInput:
				actual, err = signatures.SignSequencer(privateKey, input)
				if err == nil {
					err = signatures.VerifySequencer(publicKey, input, signature)
				}
			}
			if err != nil || (actual != nil && !bytes.Equal(actual, signature)) {
				t.Fatalf("production signature mismatch: %v", err)
			}
		})
	}
}

func TestEventPayloadUsesTypedHashAndRejectsAlternativeWire(t *testing.T) {
	payload := &pb.StationLeftPayload{LeavingStationPeerId: "station"}
	wire, err := signedlog.Canonical(payload)
	if err != nil {
		t.Fatal(err)
	}
	hashes := NewHashService()
	actual, err := hashes.ComputeEventPayloadHash(pb.EventType_STATION_LEFT, wire)
	if err != nil {
		t.Fatal(err)
	}
	expected := signedlog.HashBytes(wire)
	if !bytes.Equal(actual, expected) {
		t.Fatal("payload hash must hash typed canonical bytes directly")
	}
	wrapped, err := hashes.ComputePayloadHash(&pb.EventHashInput{PayloadHash: wire})
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(actual, wrapped) {
		t.Fatal("obsolete wrapped payload hash is still active")
	}
	for name, wire := range map[string][]byte{
		"unknown":         append(append([]byte(nil), wire...), 0xa0, 0x06, 1),
		"explicitDefault": append(append([]byte(nil), wire...), 0x22, 0),
		"duplicate":       append(append([]byte(nil), wire...), wire...),
		"oversized":       make([]byte, signedlog.MaxMessageBytes+1),
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := hashes.ComputeEventPayloadHash(pb.EventType_STATION_LEFT, wire); err == nil {
				t.Fatal("noncanonical payload accepted")
			}
		})
	}
	if _, err := hashes.ComputeEventPayloadHash(pb.EventType_EVENT_TYPE_UNSPECIFIED, wire); err == nil {
		t.Fatal("unspecified event type accepted")
	}
	if _, err := hashes.ComputeEventPayloadHash(pb.EventType(99), wire); err == nil {
		t.Fatal("unknown event type accepted")
	}
}

func TestSigningRejectsUnknownFields(t *testing.T) {
	privateKey := ed25519.NewKeyFromSeed(make([]byte, ed25519.SeedSize))
	actor := &pb.ActorSignatureInput{}
	actor.ProtoReflect().SetUnknown([]byte{0xa0, 0x06, 1})
	if _, err := NewSignatureService().SignActor(privateKey, actor); err == nil {
		t.Fatal("actor signature accepted unknown fields")
	}
	station := &pb.StationSignatureInput{}
	station.ProtoReflect().SetUnknown([]byte{0xa0, 0x06, 1})
	if _, err := NewSignatureService().SignStation(privateKey, station); err == nil {
		t.Fatal("Station signature accepted unknown fields")
	}
	sequencer := &pb.SequencerSignatureInput{}
	sequencer.ProtoReflect().SetUnknown([]byte{0xa0, 0x06, 1})
	if _, err := NewSignatureService().SignSequencer(privateKey, sequencer); err == nil {
		t.Fatal("sequencer signature accepted unknown fields")
	}
}
