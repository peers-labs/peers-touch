package domain

// ActorMaintenanceCounts reports how many verification/enrollment rows a
// privileged actor maintenance operation removed.
type ActorMaintenanceCounts struct {
	Sessions          int64 `json:"sessions"`
	Devices           int64 `json:"devices"`
	LinkOffers        int64 `json:"link_offers"`
	LinkClaims        int64 `json:"link_claims"`
	RecoveryHeads     int64 `json:"recovery_heads"`
	RecoveryRevisions int64 `json:"recovery_revisions"`
	IdentityKeys      int64 `json:"identity_keys"`
	SigningKeys       int64 `json:"signing_keys"`
}
