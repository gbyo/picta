//go:build windows

package native

import "golang.org/x/sys/windows"

// replaceFile uses MoveFileEx with write-through, so the replacement is on
// disk before Picta reports the save as done.
func replaceFile(from, to string) error {
	fromPtr, err := windows.UTF16PtrFromString(from)
	if err != nil {
		return err
	}
	toPtr, err := windows.UTF16PtrFromString(to)
	if err != nil {
		return err
	}
	return windows.MoveFileEx(fromPtr, toPtr, windows.MOVEFILE_REPLACE_EXISTING|windows.MOVEFILE_WRITE_THROUGH)
}

// Windows has no POSIX modes; Chmod there only toggles read-only.
func isChmodUnsupported(error) bool { return true }

func syncDirectory(string) {}
