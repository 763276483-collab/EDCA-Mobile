package edcatsnet

import (
	"os"
	"path/filepath"
	"tailscale.com/logpolicy"
	"testing"
)

func TestPrivateLogDir(t *testing.T) {
	root := t.TempDir()
	t.Setenv("TS_LOGS_DIR", "")
	t.Setenv("HOME", "")
	t.Setenv("XDG_CACHE_HOME", "")
	t.Setenv("LOCALAPPDATA", "")
	t.Setenv("TMPDIR", filepath.Join(root, "missing"))
	want := filepath.Join(root, "tsnet-logs")
	for i := 0; i < 2; i++ {
		if err := prepareLogDir(root); err != nil {
			t.Fatal(err)
		}
		got := logpolicy.LogsDir(func(string, ...any) { t.Fatal("unexpected fallback") })
		if got != want {
			t.Fatal(got)
		}
		entries, err := os.ReadDir(got)
		if err != nil || len(entries) != 0 {
			t.Fatal(entries, err)
		}
	}
}
func TestLogDirConflict(t *testing.T) {
	root := t.TempDir()
	t.Setenv("TS_LOGS_DIR", "unchanged")
	if err := os.WriteFile(filepath.Join(root, "tsnet-logs"), []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if prepareLogDir(root) == nil || os.Getenv("TS_LOGS_DIR") != "unchanged" {
		t.Fatal("conflict not handled")
	}
}
