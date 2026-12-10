package domain

import "testing"

func TestRatchetWireVersionCleanCut(t *testing.T) {
	for _, versions := range [][]uint32{nil, {0}, {1}, {3}, {1, 2}, {0, 2}} {
		if _, err := NormalizeSupportedWireVersions("publish", versions); err == nil {
			t.Fatalf("accepted unsupported ratchet versions %v", versions)
		}
	}
	versions, err := NormalizeSupportedWireVersions("publish", []uint32{2, 2})
	if err != nil || len(versions) != 1 || versions[0] != CurrentDirectWireVersion {
		t.Fatalf("current version was not normalized: %v, %v", versions, err)
	}
}
