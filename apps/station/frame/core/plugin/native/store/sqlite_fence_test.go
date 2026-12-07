package native

import "testing"

func TestSQLiteFenceDSN(t *testing.T) {
	for _, input := range []struct {
		dsn, want string
	}{
		{"file:permissions.db", "file:permissions.db?_txlock=immediate"},
		{"file:permissions.db?_fk=1", "file:permissions.db?_fk=1&_txlock=immediate"},
		{"file:permissions.db?_txlock=immediate", "file:permissions.db?_txlock=immediate"},
		{"file:permissions.db?_txlock=exclusive", "file:permissions.db?_txlock=exclusive"},
	} {
		got, err := sqliteFenceDSN(input.dsn)
		if err != nil || got != input.want {
			t.Fatalf("SQLite fence options: got=%q error=%v", got, err)
		}
	}
	for _, input := range []string{
		"file:permissions.db?_txlock=deferred",
		"file:permissions.db?_txlock=",
		"file:permissions.db?_txlock=immediate&_txlock=deferred",
	} {
		if _, err := sqliteFenceDSN(input); err == nil {
			t.Fatal("SQLite configuration weakened the permission fence")
		}
	}
}
