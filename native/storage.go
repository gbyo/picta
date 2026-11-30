package native

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
)

// Storage holds machine-local state: preferences (which display, window size,
// last folder, update checks) and crash recovery. Neither is ever part of a
// .picta, .pictateam or .pictaset file, and a corrupt copy of either must
// never stop Picta from starting.
type Storage struct {
	configDir string
	dataDir   string
}

const (
	appIdentifier    = "org.picta.desktop"
	prefsFileName    = "preferences.json"
	recoveryFileName = "recovery.json"
)

// NewStorage uses the same folders earlier (Tauri) builds of Picta used, so
// preferences and unsaved work carry across the upgrade.
func NewStorage() (*Storage, error) {
	config, err := os.UserConfigDir()
	if err != nil {
		return nil, fmt.Errorf("could not locate the settings folder: %w", err)
	}
	data, err := userDataDir()
	if err != nil {
		return nil, fmt.Errorf("could not locate the recovery folder: %w", err)
	}
	return &Storage{
		configDir: filepath.Join(config, appIdentifier),
		dataDir:   filepath.Join(data, appIdentifier),
	}, nil
}

// userDataDir mirrors the platform conventions Tauri's app_data_dir used:
// XDG data home on Linux, the config folder elsewhere.
func userDataDir() (string, error) {
	if runtime.GOOS != "linux" {
		return os.UserConfigDir()
	}
	if dir := os.Getenv("XDG_DATA_HOME"); filepath.IsAbs(dir) {
		return dir, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".local", "share"), nil
}

func (s *Storage) prefsPath() string    { return filepath.Join(s.configDir, prefsFileName) }
func (s *Storage) recoveryPath() string { return filepath.Join(s.dataDir, recoveryFileName) }

// LoadPrefs returns the stored preferences, or nil when there are none or
// they cannot be read. The frontend validates every field.
func (s *Storage) LoadPrefs() any { return readJSON(s.prefsPath()) }

// SavePrefs replaces the preferences file atomically.
func (s *Storage) SavePrefs(value any) error {
	if err := writeJSON(s.prefsPath(), value); err != nil {
		return fmt.Errorf("Could not save settings: %w", err)
	}
	return nil
}

// LoadRecovery returns the crash-recovery snapshot, or nil.
func (s *Storage) LoadRecovery() any { return readJSON(s.recoveryPath()) }

// SaveRecovery replaces the crash-recovery snapshot atomically.
func (s *Storage) SaveRecovery(value any) error {
	if err := writeJSON(s.recoveryPath(), value); err != nil {
		return fmt.Errorf("Could not save recovery data: %w", err)
	}
	return nil
}

// ClearRecovery discards the snapshot. Succeeds when there is none.
func (s *Storage) ClearRecovery() error {
	err := os.Remove(s.recoveryPath())
	if err == nil || errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return fmt.Errorf("Could not discard recovery data: %w", err)
}

// readJSON treats anything unreadable, oversized or corrupt as absent.
func readJSON(path string) any {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxDocumentBytes {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var value any
	if json.Unmarshal(data, &value) != nil {
		return nil
	}
	return value
}

func writeJSON(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return fmt.Errorf("could not encode: %w", err)
	}
	if len(data) > maxDocumentBytes {
		return errors.New("the data is too large")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("could not create %s: %w", filepath.Dir(path), err)
	}
	return atomicWrite(path, data)
}
