package native

import (
	"fmt"
	"os"
	"path/filepath"
)

// atomicWrite replaces path without ever truncating the previous contents.
//
// The new contents go to a temporary file beside the destination, are flushed
// to disk, and only then renamed over it. A failure at any step removes the
// temporary file and leaves the destination untouched.
func atomicWrite(path string, contents []byte) error {
	return atomicWriteWith(path, contents, replaceFile)
}

func atomicWriteWith(path string, contents []byte, replace func(from, to string) error) (err error) {
	parent := filepath.Dir(path)
	temporary, err := os.CreateTemp(parent, ".picta-write-*")
	if err != nil {
		return fmt.Errorf("Could not create a temporary file for %s: %w", path, err)
	}
	name := temporary.Name()
	defer func() {
		if err != nil {
			_ = temporary.Close()
			_ = os.Remove(name)
		}
	}()

	// Keep the permissions of the file being replaced; new files get the usual
	// user-writable, world-readable mode rather than CreateTemp's 0600.
	mode := os.FileMode(0o644)
	if info, statErr := os.Stat(path); statErr == nil {
		mode = info.Mode().Perm()
	}
	if err = temporary.Chmod(mode); err != nil && !isChmodUnsupported(err) {
		return fmt.Errorf("Could not prepare the new contents: %w", err)
	}
	err = nil

	if _, err = temporary.Write(contents); err != nil {
		return fmt.Errorf("Could not write the new contents: %w", err)
	}
	if err = temporary.Sync(); err != nil {
		return fmt.Errorf("Could not flush the new contents to disk: %w", err)
	}
	if err = temporary.Close(); err != nil {
		return fmt.Errorf("Could not finish writing the new contents: %w", err)
	}
	if err = replace(name, path); err != nil {
		return fmt.Errorf("Could not replace %s: %w", path, err)
	}
	syncDirectory(parent)
	return nil
}
