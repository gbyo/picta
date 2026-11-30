package native

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// Files is the frontend's only filesystem access. It can read and replace
// Picta's own documents, ask whether paths exist, and reveal a file in the
// file manager — nothing else. The extension allow-lists are what stop a
// document from widening Picta's reach: a path inside a .picta file is data,
// never a grant.
type Files struct{}

// maxDocumentBytes is generous for documents that store paths only, and small
// enough that picking a huge file by mistake cannot stall the app.
const maxDocumentBytes = 8 << 20

var (
	imageExtensions    = []string{"png", "jpg", "jpeg", "webp"}
	videoExtensions    = []string{"mp4", "webm"}
	documentExtensions = []string{"picta", "pictateam", "pictaset"}
)

func extensionIn(path string, allowed []string) bool {
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(path)), ".")
	if ext == "" {
		return false
	}
	for _, candidate := range allowed {
		if ext == candidate {
			return true
		}
	}
	return false
}

func isImagePath(path string) bool    { return extensionIn(path, imageExtensions) }
func isVideoPath(path string) bool    { return extensionIn(path, videoExtensions) }
func isMediaPath(path string) bool    { return isImagePath(path) || isVideoPath(path) }
func isDocumentPath(path string) bool { return extensionIn(path, documentExtensions) }
func isAllowedPath(path string) bool  { return isDocumentPath(path) || isMediaPath(path) }
func isShowPath(path string) bool     { return extensionIn(path, []string{"picta"}) }

// ReadDocument returns the text of a .picta, .pictateam or .pictaset file.
func (Files) ReadDocument(path string) (string, error) {
	if !isDocumentPath(path) {
		return "", errors.New("Picta can only open .picta, .pictateam or .pictaset files.")
	}
	info, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("Could not open this file: %s", describeFSError(err))
	}
	if !info.Mode().IsRegular() {
		return "", errors.New("That path is not a file.")
	}
	if info.Size() > maxDocumentBytes {
		return "", errors.New("That file is too large for a Picta data file.")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("Could not read this file: %s", describeFSError(err))
	}
	return string(data), nil
}

// WriteDocument atomically replaces a .picta, .pictateam or .pictaset file.
func (Files) WriteDocument(path, contents string) error {
	if !isDocumentPath(path) {
		return errors.New("Picta can only save .picta, .pictateam or .pictaset files.")
	}
	if parent := filepath.Dir(path); parent != "" {
		if info, err := os.Stat(parent); err != nil || !info.IsDir() {
			return errors.New("That folder no longer exists.")
		}
	}
	if len(contents) > maxDocumentBytes {
		return errors.New("That Picta data file is too large.")
	}
	return atomicWrite(path, []byte(contents))
}

// PathsExist reports, for each path, whether it is an existing regular file
// of a type Picta handles.
func (Files) PathsExist(paths []string) []bool {
	result := make([]bool, len(paths))
	for i, path := range paths {
		if !isAllowedPath(path) {
			continue
		}
		info, err := os.Stat(path)
		result[i] = err == nil && info.Mode().IsRegular()
	}
	return result
}

// Reveal shows one of Picta's documents or a supported media file in the
// platform file manager. Deliberately narrower than a generic "open".
func (Files) Reveal(path string) error {
	if !isAllowedPath(path) {
		return errors.New("Picta can only reveal its own files and supported media.")
	}
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		return errors.New("That file no longer exists.")
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("explorer", "/select,"+path)
	case "darwin":
		cmd = exec.Command("open", "-R", path)
	default:
		cmd = exec.Command("xdg-open", filepath.Dir(path))
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("Could not open the file manager: %s", err)
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

// startupShow returns the first non-flag argument that names an existing
// .picta file, so a file association or a drag onto the executable opens it.
func startupShow(args []string) string {
	for _, arg := range args {
		if strings.HasPrefix(arg, "-") || !isShowPath(arg) {
			continue
		}
		info, err := os.Stat(arg)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if absolute, err := filepath.Abs(arg); err == nil {
			return absolute
		}
		return arg
	}
	return ""
}

// describeFSError turns an OS error into the short reason an operator can act on.
func describeFSError(err error) string {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "it does not exist."
	case errors.Is(err, fs.ErrPermission):
		return "permission denied."
	default:
		var pathErr *fs.PathError
		if errors.As(err, &pathErr) {
			return pathErr.Err.Error()
		}
		return err.Error()
	}
}
