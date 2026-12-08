package native

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// Exports lets the frontend gather a show and its media into a new folder.
//
// It is deliberately narrower than a general copy. Begin creates exactly one
// new, empty folder inside a folder the operator picked and remembers it for
// this run. Copy then copies one supported image or video into that remembered
// folder and nowhere else: the source must be an existing media file, the
// destination must be a new file of the same type inside an export folder
// Begin made, and an existing file is never replaced. The show file itself is
// written with Files.WriteDocument like any other save.
type Exports struct {
	mu    sync.Mutex
	roots map[string]bool
}

// NewExports returns an Exports with no export folders yet.
func NewExports() *Exports { return &Exports{roots: map[string]bool{}} }

// maxUniqueFolders bounds the "Name 2", "Name 3" search for a free folder name.
const maxUniqueFolders = 999

// validEntryName reports whether name is one plain file or folder name that is
// also safe on Windows: no separators, no reserved characters, no trailing dot
// or space, not "." or "..".
func validEntryName(name string) bool {
	if name == "" || name == "." || name == ".." {
		return false
	}
	if strings.ContainsAny(name, "<>:\"/\\|?*") {
		return false
	}
	for _, r := range name {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return !strings.HasSuffix(name, ".") && !strings.HasSuffix(name, " ")
}

// Begin creates a new folder called name (or "name 2", "name 3", … when that
// exists) inside parent and returns its absolute path. Copy may write into it
// for the rest of this run.
func (e *Exports) Begin(parent, name string) (string, error) {
	if !filepath.IsAbs(parent) {
		return "", errors.New("Choose a folder to export into.")
	}
	if info, err := os.Stat(parent); err != nil || !info.IsDir() {
		return "", errors.New("That folder no longer exists.")
	}
	if !validEntryName(name) {
		return "", errors.New("That is not a usable folder name.")
	}
	for attempt := 1; attempt <= maxUniqueFolders; attempt++ {
		candidate := name
		if attempt > 1 {
			candidate = fmt.Sprintf("%s %d", name, attempt)
		}
		path := filepath.Join(parent, candidate)
		err := os.Mkdir(path, 0o755)
		if err == nil {
			e.mu.Lock()
			e.roots[filepath.Clean(path)] = true
			e.mu.Unlock()
			return path, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return "", fmt.Errorf("Could not create the export folder: %s", describeFSError(err))
		}
	}
	return "", errors.New("Could not find a free name for the export folder.")
}

// insideExport reports whether path is strictly inside a folder Begin made.
func (e *Exports) insideExport(path string) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	for root := range e.roots {
		rel, err := filepath.Rel(root, path)
		if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			continue
		}
		for _, part := range strings.Split(rel, string(filepath.Separator)) {
			if !validEntryName(part) {
				return false
			}
		}
		return true
	}
	return false
}

// Copy copies the media file `from` to the new file `to` inside an export
// folder and returns the number of bytes written. The copy is written beside
// its destination and renamed into place, so a failure leaves no partial file.
func (e *Exports) Copy(from, to string) (int64, error) {
	if !filepath.IsAbs(from) || !filepath.IsAbs(to) {
		return 0, errors.New("Export paths must be absolute.")
	}
	if !isMediaPath(from) {
		return 0, fmt.Errorf("%s is not a supported media type.", filepath.Base(from))
	}
	if !strings.EqualFold(filepath.Ext(from), filepath.Ext(to)) {
		return 0, errors.New("An exported file keeps its type.")
	}
	to = filepath.Clean(to)
	if !e.insideExport(to) {
		return 0, errors.New("That is not inside an export folder Picta created.")
	}
	info, err := os.Stat(from)
	if err != nil {
		return 0, fmt.Errorf("Could not read %s: %s", filepath.Base(from), describeFSError(err))
	}
	if !info.Mode().IsRegular() {
		return 0, fmt.Errorf("%s is not a file.", filepath.Base(from))
	}
	if _, err := os.Lstat(to); err == nil {
		return 0, fmt.Errorf("%s already exists in the export.", filepath.Base(to))
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return 0, fmt.Errorf("Could not create a folder in the export: %s", describeFSError(err))
	}
	return atomicCopy(from, to, replaceFile)
}

// atomicCopy streams from into a temporary file beside to, flushes it, and
// renames it into place. A failure at any step removes the temporary file.
func atomicCopy(from, to string, replace func(from, to string) error) (written int64, err error) {
	source, err := os.Open(from)
	if err != nil {
		return 0, fmt.Errorf("Could not read %s: %s", filepath.Base(from), describeFSError(err))
	}
	defer source.Close()
	parent := filepath.Dir(to)
	temporary, err := os.CreateTemp(parent, ".picta-write-*")
	if err != nil {
		return 0, fmt.Errorf("Could not create a file in the export: %s", describeFSError(err))
	}
	name := temporary.Name()
	defer func() {
		if err != nil {
			_ = temporary.Close()
			_ = os.Remove(name)
		}
	}()
	if err = temporary.Chmod(0o644); err != nil && !isChmodUnsupported(err) {
		return 0, fmt.Errorf("Could not prepare %s: %w", filepath.Base(to), err)
	}
	err = nil
	if written, err = io.Copy(temporary, source); err != nil {
		return 0, fmt.Errorf("Could not copy %s: %s", filepath.Base(from), describeFSError(err))
	}
	if err = temporary.Sync(); err != nil {
		return 0, fmt.Errorf("Could not flush %s to disk: %s", filepath.Base(to), describeFSError(err))
	}
	if err = temporary.Close(); err != nil {
		return 0, fmt.Errorf("Could not finish writing %s: %s", filepath.Base(to), describeFSError(err))
	}
	if err = replace(name, to); err != nil {
		return 0, fmt.Errorf("Could not place %s: %s", filepath.Base(to), describeFSError(err))
	}
	syncDirectory(parent)
	return written, nil
}
