//go:build !windows

package native

import "os"

func replaceFile(from, to string) error { return os.Rename(from, to) }

func isChmodUnsupported(error) bool { return false }

// syncDirectory makes the rename itself durable after a power loss.
func syncDirectory(path string) {
	if directory, err := os.Open(path); err == nil {
		_ = directory.Sync()
		_ = directory.Close()
	}
}
