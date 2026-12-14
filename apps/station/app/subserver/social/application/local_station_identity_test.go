package application

import "testing"

func TestIsLocalStationHomeAcceptsPrimaryAndAliases(t *testing.T) {
	svc := &FeedLogService{localStation: "12D3KooWHh3Node"}
	if !svc.isLocalStationHome("12D3KooWHh3Node") {
		t.Fatal("primary node identity must be local")
	}
	svc.AddLocalStationAlias("  12D3KooWJHGroot  ")
	if !svc.isLocalStationHome("12D3KooWJHGroot") {
		t.Fatal("logical root alias must be local")
	}
	if svc.isLocalStationHome("12D3KooWRemote") {
		t.Fatal("a remote station must not be considered local")
	}
	if svc.isLocalStationHome("") {
		t.Fatal("empty home must not be local")
	}
	// Adding the primary again is a no-op and must not panic.
	svc.AddLocalStationAlias("12D3KooWHh3Node")
	svc.AddLocalStationAlias("")
}

func TestAddLocalStationAliasSkipsEmptyAndPrimary(t *testing.T) {
	svc := &FeedLogService{localStation: "root"}
	svc.AddLocalStationAlias("root")
	svc.AddLocalStationAlias("")
	if len(svc.localStationAliases) != 0 {
		t.Fatalf("expected no aliases, got %v", svc.localStationAliases)
	}
}

func TestIsLocalStationHomeUsesLazyIdentityResolver(t *testing.T) {
	root := "12D3KooWJHGroot"
	svc := &FeedLogService{localStation: "12D3KooWHh3Node"}
	published := false
	svc.SetLocalStationIdentity(func() string {
		if !published {
			return ""
		}
		return root
	})
	if svc.isLocalStationHome(root) {
		t.Fatal("root must not be local before the resolver publishes it")
	}
	published = true
	if !svc.isLocalStationHome(root) {
		t.Fatal("lazily resolved logical root must be accepted as local")
	}
	if svc.isLocalStationHome("12D3KooWRemote") {
		t.Fatal("a remote identity must not be accepted via the resolver")
	}
}
