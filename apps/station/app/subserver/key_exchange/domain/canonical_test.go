package domain

import "testing"

func TestRatchetWireVersionCleanCut(t *testing.T) {
	// Pre-launch baseline is version 1: there is no released legacy wire
	// format, so the phantom version 2 and any mixed set are rejected.
	for _, versions := range [][]uint32{nil, {}, {0}, {2}, {3}, {1, 2}, {0, 2}} {
		if _, err := NormalizeSupportedWireVersions("publish", versions); err == nil {
			t.Fatalf("accepted unsupported ratchet versions %v", versions)
		}
	}
	versions, err := NormalizeSupportedWireVersions("publish", []uint32{1, 1})
	if err != nil || len(versions) != 1 || versions[0] != CurrentDirectWireVersion {
		t.Fatalf("current version was not normalized: %v, %v", versions, err)
	}
}
