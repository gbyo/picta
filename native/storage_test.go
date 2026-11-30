package native

import (
	"os"
	"path/filepath"
	"testing"
)

func testStorage(t *testing.T) *Storage {
	dir := t.TempDir()
	return &Storage{configDir: filepath.Join(dir, "config"), dataDir: filepath.Join(dir, "data")}
}

func TestPrefsRoundTripAndCreateFolders(t *testing.T) {
	s := testStorage(t)
	if s.LoadPrefs() != nil {
		t.Fatal("no prefs yet should be nil")
	}
	if err := s.SavePrefs(map[string]any{"updateChecks": false}); err != nil {
		t.Fatal(err)
	}
	prefs, ok := s.LoadPrefs().(map[string]any)
	if !ok || prefs["updateChecks"] != false {
		t.Fatalf("got %v", s.LoadPrefs())
	}
	if updateChecksEnabled(s) {
		t.Fatal("update checks should read as off")
	}
}

func TestCorruptStateIsIgnored(t *testing.T) {
	s := testStorage(t)
	_ = os.MkdirAll(s.dataDir, 0o755)
	_ = os.WriteFile(s.recoveryPath(), []byte("{not json"), 0o644)
	if s.LoadRecovery() != nil {
		t.Fatal("corrupt recovery should load as nil")
	}
	if !updateChecksEnabled(s) {
		t.Fatal("missing prefs default to update checks on")
	}
}

func TestRecoveryLifecycle(t *testing.T) {
	s := testStorage(t)
	if err := s.ClearRecovery(); err != nil {
		t.Fatalf("clearing nothing: %v", err)
	}
	if err := s.SaveRecovery(map[string]any{"version": 1.0}); err != nil {
		t.Fatal(err)
	}
	if s.LoadRecovery() == nil {
		t.Fatal("recovery should load")
	}
	if err := s.ClearRecovery(); err != nil || s.LoadRecovery() != nil {
		t.Fatalf("clear: %v", err)
	}
}
