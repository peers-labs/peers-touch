package signedlog

import (
	"strings"
	"testing"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/known/structpb"
)

func TestDecodeRejectsNoncanonicalWire(t *testing.T) {
	for name, wire := range map[string][]byte{
		"unknown":   {0xa0, 0x06, 1},
		"duplicate": {0x0a, 1, 'a', 0x0a, 1, 'b'},
		"reordered": {0x12, 1, 'b', 0x0a, 1, 'a'},
		"overlong":  {0x0a, 0x81, 0, 'a'},
		"truncated": {0x0a, 2, 'a'},
		"oversized": make([]byte, MaxMessageBytes+1),
	} {
		t.Run(name, func(t *testing.T) {
			if err := Decode(wire, &descriptorpb.FileDescriptorProto{}); err == nil {
				t.Fatal("alternative wire accepted")
			}
		})
	}
	if err := Decode(nil, nil); err == nil {
		t.Fatal("nil destination accepted")
	}
}

func TestCanonicalRejectsRecursiveUnknownMapsAndOversize(t *testing.T) {
	nested := &descriptorpb.FileDescriptorProto{}
	nested.ProtoReflect().SetUnknown([]byte{0xa0, 0x06, 1})
	for name, message := range map[string]proto.Message{
		"nil":           nil,
		"emptyMap":      &structpb.Struct{},
		"nestedUnknown": &descriptorpb.FileDescriptorSet{File: []*descriptorpb.FileDescriptorProto{nested}},
		"oversized":     &descriptorpb.FileDescriptorProto{Name: proto.String(strings.Repeat("a", MaxMessageBytes))},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := Canonical(message); err == nil {
				t.Fatal("invalid signing message accepted")
			}
		})
	}
}
