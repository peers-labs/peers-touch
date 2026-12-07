package groupcall

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	actorpersistence "github.com/peers-labs/peers-touch/station/app/subserver/actor_identity/infrastructure/persistence"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	"github.com/peers-labs/peers-touch/station/frame/core/facility/mediaaccess"
	"github.com/peers-labs/peers-touch/station/frame/core/facility/session"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func openMediaTestDatabase(t *testing.T, name string) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(name+"?_txlock=immediate&_busy_timeout=1000&_journal_mode=WAL"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	pool.SetMaxOpenConns(1)
	pool.SetMaxIdleConns(1)
	t.Cleanup(func() { _ = pool.Close() })
	return db
}

func TestGrantPersistenceRejectsSharedSQLite(t *testing.T) {
	name := filepath.Join(t.TempDir(), "permissions.db")
	db := openMediaTestDatabase(t, name)
	for _, media := range []*gorm.DB{db, openMediaTestDatabase(t, name)} {
		if err := initializeGrantPersistence(context.Background(), db, media); err == nil {
			t.Fatal("permission and media commits shared a SQLite file")
		}
	}
}

func TestGrantPersistenceMigration(t *testing.T) {
	for _, failure := range []string{"none", "target copy", "source removal"} {
		t.Run(failure, func(t *testing.T) {
			source := openMediaTestDatabase(t, filepath.Join(t.TempDir(), "permissions.db"))
			media, _, _ := newGroupCallFixture(t)
			if err := source.AutoMigrate(&endpointGrant{}, &invitationDecision{}); err != nil {
				t.Fatal(err)
			}
			g := testEndpointGrant()
			g.Status, g.ParticipantSID = grantRevoked, "PA-public"
			home := g
			home.Side, home.Ejected = grantHome, true
			for _, row := range []endpointGrant{g, home} {
				if err := source.Create(&row).Error; err != nil {
					t.Fatal(err)
				}
			}
			decision := invitationDecision{ConversationID: g.ConversationID, ActorPTID: g.ActorPTID, RoomSID: "RM-public"}
			if err := source.Create(&decision).Error; err != nil {
				t.Fatal(err)
			}
			injected := errors.New("public migration failure")
			switch failure {
			case "target copy":
				if err := media.db.Callback().Create().Before("gorm:create").Register("test:copy", func(tx *gorm.DB) {
					tx.AddError(injected)
				}); err != nil {
					t.Fatal(err)
				}
			case "source removal":
				if err := source.Callback().Raw().Before("gorm:raw").Register("test:drop", func(tx *gorm.DB) {
					if strings.HasPrefix(tx.Statement.SQL.String(), "DROP TABLE") {
						tx.AddError(injected)
					}
				}); err != nil {
					t.Fatal(err)
				}
			}
			err := initializeGrantPersistence(context.Background(), source, media.db)
			if failure != "none" {
				if !errors.Is(err, injected) || !source.Migrator().HasTable(&endpointGrant{}) {
					t.Fatalf("migration failure lost its original owner: %v", err)
				}
				if failure == "target copy" {
					media.db.Callback().Create().Remove("test:copy")
				} else {
					source.Callback().Raw().Remove("test:drop")
					if err := media.db.Model(&endpointGrant{}).Where("side = ?", grantAuthority).
						Update("ejected", true).Error; err != nil {
						t.Fatal(err)
					}
				}
				err = initializeGrantPersistence(context.Background(), source, media.db)
			}
			if err != nil {
				t.Fatal(err)
			}
			for _, expected := range []endpointGrant{g, home} {
				row := readGrant(t, media, expected.GrantID, expected.Side)
				if !sameGrant(row, expected) || row.Status != grantRevoked ||
					row.ParticipantSID != expected.ParticipantSID ||
					(expected.Ejected && !row.Ejected) ||
					(failure == "source removal" && !row.Ejected) {
					t.Fatalf("migration changed durable media state: %+v", row)
				}
			}
			var count int64
			if err := media.db.Model(&invitationDecision{}).Count(&count).Error; err != nil || count != 1 {
				t.Fatalf("invitation migration: count=%d error=%v", count, err)
			}
			if source.Migrator().HasTable(&endpointGrant{}) || source.Migrator().HasTable(&invitationDecision{}) {
				t.Fatal("former media owner remained active")
			}
		})
	}
}

func newSessionMediaFixture(t *testing.T) (*subServer, *groupCallTestRoomProvider, *session.DBStore, *gorm.DB, *session.Session) {
	t.Helper()
	media, provider, federation := newGroupCallFixture(t)
	federation.localStation = testGroupCallAuthority
	pool, err := media.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	pool.SetMaxOpenConns(1)
	pool.SetMaxIdleConns(1)
	permissions := openMediaTestDatabase(t, filepath.Join(t.TempDir(), "permissions.db"))
	if err := permissions.Exec("CREATE TABLE touch_actor (id INTEGER PRIMARY KEY, ptid TEXT)").Error; err != nil {
		t.Fatal(err)
	}
	if err := permissions.Exec("INSERT INTO touch_actor (id, ptid) VALUES (?, ?)", 41, testGroupCallActor).Error; err != nil {
		t.Fatal(err)
	}
	store := session.NewDBStore(func(context.Context) (*gorm.DB, error) { return permissions, nil }, time.Hour)
	if err := store.AutoMigrate(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := initializeGrantPersistence(context.Background(), permissions, media.db); err != nil {
		t.Fatal(err)
	}
	source := &session.Session{
		ID: "public-source", UserID: 41, ExpiresAt: time.Now().Add(time.Hour),
		Data: map[string]interface{}{
			"device_type": string(session.DeviceTypeDesktop), "station_peer_id": testGroupCallAuthority,
			"device_id": "device-alice", "lifecycle_generation": uint64(1),
		},
	}
	if _, _, err := store.CreateWithKick(context.Background(), source, session.DeviceTypeDesktop); err != nil {
		t.Fatal(err)
	}
	previous := coreauth.GetGlobalSessionValidator()
	coreauth.SetGlobalSessionValidator(store)
	mediaaccess.Register(media)
	t.Cleanup(func() {
		mediaaccess.Register(nil)
		coreauth.SetGlobalSessionValidator(previous)
	})
	return media, provider, store, permissions, source
}

func TestOriginalSessionMediaRevocationWithSingleConnections(t *testing.T) {
	for _, operation := range []string{"takeover", "create", "set", "shorten expiry", "delete", "device logout", "account logout", "expiry cleanup"} {
		for _, failEject := range []bool{false, true} {
			name := operation
			if failEject {
				name += "/failed eject"
			}
			t.Run(name, func(t *testing.T) {
				media, provider, store, permissions, source := newSessionMediaFixture(t)
				g := testEndpointGrant()
				g.Home, g.SessionID = testGroupCallAuthority, source.ID
				g.Status, g.ParticipantSID = grantAdmitted, "PA-public"
				home := g
				home.Side = grantHome
				for _, row := range []endpointGrant{g, home} {
					if err := media.db.Create(&row).Error; err != nil {
						t.Fatal(err)
					}
				}
				if operation == "expiry cleanup" {
					if err := permissions.Model(&session.SessionRecord{}).Where("session_id = ?", source.ID).
						Update("expires_at", time.Now().Add(-time.Hour)).Error; err != nil {
						t.Fatal(err)
					}
				}
				replacement := &session.Session{
					ID: "public-replacement", UserID: 41, ExpiresAt: time.Now().Add(time.Hour),
					Data: map[string]interface{}{
						"device_type": string(session.DeviceTypeDesktop), "station_peer_id": testGroupCallAuthority,
						"device_id": "device-alice", "lifecycle_generation": uint64(2),
					},
				}
				ejectError := errors.New("public SFU unavailable")
				run := func() error {
					ctx, cancel := context.WithTimeout(context.Background(), time.Second)
					defer cancel()
					switch operation {
					case "takeover":
						_, _, err := store.Takeover(ctx, source.ID, replacement, session.DeviceTypeDesktop)
						return err
					case "create":
						_, _, err := store.CreateWithKick(ctx, replacement, session.DeviceTypeDesktop)
						return err
					case "set":
						return store.Set(ctx, replacement.ID, replacement)
					case "shorten expiry":
						replacement.ID = source.ID
						replacement.ExpiresAt = time.Now().Add(10 * time.Minute)
						return store.Set(ctx, source.ID, replacement)
					case "delete":
						return store.Delete(ctx, source.ID)
					case "device logout":
						_, err := store.RevokeByUserAndDevice(ctx, 41, session.DeviceBinding{
							StationPeerID: testGroupCallAuthority, DeviceID: "device-alice",
						}, "logout")
						return err
					case "account logout":
						_, err := store.RevokeByUser(ctx, 41, "logout")
						return err
					default:
						return store.Cleanup(ctx)
					}
				}
				if failEject {
					provider.removeErr = ejectError
					if err := run(); !errors.Is(err, ejectError) {
						t.Fatalf("failed ejection did not prevent permission mutation: %v", err)
					}
					var row session.SessionRecord
					if err := permissions.Where("session_id = ?", source.ID).Take(&row).Error; err != nil || row.Revoked {
						t.Fatalf("original permission did not roll back: %v", err)
					}
					for _, side := range []string{grantHome, grantAuthority} {
						row := readGrant(t, media, g.GrantID, side)
						if row.Status != grantRevoked || row.Ejected {
							t.Fatal("failed permission mutation lost independent tombstone")
						}
					}
					provider.removeErr = nil
				}
				if err := run(); err != nil {
					t.Fatal(err)
				}
				for _, side := range []string{grantHome, grantAuthority} {
					row := readGrant(t, media, g.GrantID, side)
					if row.Status != grantRevoked || !row.Ejected {
						t.Fatal("permission mutation completed before media ejection")
					}
				}
				if err := media.admit(context.Background(), roomName(g.ConversationID), g.identity(), "PA-replay"); err == nil {
					t.Fatal("revoked token regained media")
				}
			})
		}
	}
}

type permissionDatabaseMediaFence struct{ db *gorm.DB }

func (f permissionDatabaseMediaFence) WithGroupCallFence(ctx context.Context, _ string, _ mediaaccess.Endpoint, _ string, _ uint64, commit func() error) error {
	return f.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var actor struct{ ID uint64 }
		if err := tx.Table("touch_actor").Take(&actor).Error; err != nil {
			return err
		}
		return commit()
	})
}

func TestSameStationHomeIssueAndAdmissionWithSingleConnections(t *testing.T) {
	media, provider, store, permissions, source := newSessionMediaFixture(t)
	createMediaTestDevice(t, permissions)
	media.authorityFence = permissionDatabaseMediaFence{permissions}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	result, err := media.issueHome(ctx, &coreauth.Subject{ID: testGroupCallActor, SessionID: source.ID},
		testGroupCallID, testGroupCallAuthority, testGroupCallFederation, testGroupCallEpoch)
	if err != nil {
		t.Fatal(err)
	}
	if err := media.admit(ctx, result.RoomName, result.ParticipantIdentity, "PA-public"); err != nil {
		t.Fatal(err)
	}
	if provider.admittedSID != "PA-public" {
		t.Fatal("same-Station media was not admitted")
	}
	if _, err := store.RevokeByUser(ctx, 41, "logout"); err != nil {
		t.Fatal(err)
	}
	if err := media.admit(ctx, result.RoomName, result.ParticipantIdentity, "PA-replay"); err == nil {
		t.Fatal("same-Station tombstone allowed replay")
	}
}

func createMediaTestDevice(t *testing.T, permissions *gorm.DB) {
	t.Helper()
	if err := permissions.AutoMigrate(&actorpersistence.ActorDeviceModel{}); err != nil {
		t.Fatal(err)
	}
	device := actorpersistence.ActorDeviceModel{
		PTID: testGroupCallActor, DeviceID: "device-alice", PublicKey: make([]byte, 32),
		VerificationSource: 1, ProfileVersion: 1,
	}
	if err := permissions.Create(&device).Error; err != nil {
		t.Fatal(err)
	}
}

func TestSQLiteSessionFenceSerializesGrantIssueAndTakeover(t *testing.T) {
	media, _, store, permissions, source := newSessionMediaFixture(t)
	createMediaTestDevice(t, permissions)
	pool, err := permissions.DB()
	if err != nil {
		t.Fatal(err)
	}
	// Two connections expose the absence of SQLite SELECT FOR UPDATE; the
	// Store's BEGIN IMMEDIATE must serialize the original Session owners.
	pool.SetMaxOpenConns(2)
	pool.SetMaxIdleConns(2)
	media.authorityFence = permissionDatabaseMediaFence{permissions}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	type issuerContextKey struct{}
	held, release := make(chan struct{}), make(chan struct{})
	if err := permissions.Callback().Query().After("gorm:query").Register("test:hold-session", func(tx *gorm.DB) {
		if tx.Statement.Context.Value(issuerContextKey{}) == true && tx.Statement.Table == "actor_sessions" {
			close(held)
			<-release
		}
	}); err != nil {
		t.Fatal(err)
	}
	issued := make(chan error, 1)
	go func() {
		_, err := media.issueHome(context.WithValue(ctx, issuerContextKey{}, true),
			&coreauth.Subject{ID: testGroupCallActor, SessionID: source.ID},
			testGroupCallID, testGroupCallAuthority, testGroupCallFederation, testGroupCallEpoch)
		issued <- err
	}()
	select {
	case <-held:
	case <-ctx.Done():
		close(release)
		<-issued
		t.Fatal("original Session issue did not reach its held fence")
	}
	takenOver := make(chan error, 1)
	go func() {
		_, _, err := store.Takeover(ctx, source.ID, &session.Session{
			ID: "public-replacement", UserID: 41, ExpiresAt: time.Now().Add(time.Hour),
		}, session.DeviceTypeDesktop)
		takenOver <- err
	}()
	select {
	case err := <-takenOver:
		close(release)
		<-issued
		t.Fatalf("takeover crossed the original issue fence: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	close(release)
	if err := <-issued; errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	if err := <-takenOver; err != nil {
		t.Fatal(err)
	}
	var grants []endpointGrant
	if err := media.db.Find(&grants).Error; err != nil || len(grants) == 0 {
		t.Fatalf("original issuer left no observable grant: %v", err)
	}
	for _, grant := range grants {
		if grant.Status != grantRevoked || !grant.Ejected {
			t.Fatal("concurrent takeover missed a newly issued grant")
		}
	}
}
