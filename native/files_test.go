package native

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRecognisesSupportedTypesCaseInsensitively(t *testing.T) {
	for _, good := range []string{"a.png", "a.PNG", "a.jpg", "a.jpeg", "a.webp", "clip.mp4", "clip.MP4", "clip.webm", "show.picta", "team.pictateam", "ads.pictaset"} {
		if !isAllowedPath(good) {
			t.Errorf("%s should be allowed", good)
		}
	}
	for _, bad := range []string{"a.gif", "a.pdf", "a.exe", "a.svg", "clip.mov", "clip.mkv", "show.json", "picta", ""} {
		if isAllowedPath(bad) {
			t.Errorf("%s should not be allowed", bad)
		}
	}
}

func TestRefusesNonDocumentPaths(t *testing.T) {
	files := Files{}
	if _, err := files.ReadDocument("/etc/hosts"); err == nil {
		t.Fatal("read of /etc/hosts should fail")
	}
	if err := files.WriteDocument(filepath.Join(t.TempDir(), "x.json"), "{}"); err == nil {
		t.Fatal("write of .json should fail")
	}
	if err := files.Reveal("/etc/hosts"); err == nil {
		t.Fatal("reveal of /etc/hosts should fail")
	}
	if err := files.Reveal("/definitely/not/here/clip.mp4"); err == nil || !strings.Contains(err.Error(), "no longer exists") {
		t.Fatalf("missing file reveal: %v", err)
	}
}

func TestWritesAndReadsEveryDocumentType(t *testing.T) {
	dir := t.TempDir()
	files := Files{}
	for _, ext := range documentExtensions {
		path := filepath.Join(dir, "new."+ext)
		if err := files.WriteDocument(path, `{"ext":"`+ext+`"}`); err != nil {
			t.Fatal(err)
		}
		text, err := files.ReadDocument(path)
		if err != nil || text != `{"ext":"`+ext+`"}` {
			t.Fatalf("round trip %s: %q %v", ext, text, err)
		}
	}
}

func TestRejectsOversizedDocuments(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "big.picta")
	if err := os.WriteFile(path, make([]byte, maxDocumentBytes+1), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := (Files{}).ReadDocument(path); err == nil {
		t.Fatal("oversized read should fail")
	}
	if err := (Files{}).WriteDocument(filepath.Join(dir, "w.picta"), strings.Repeat("x", maxDocumentBytes+1)); err == nil {
		t.Fatal("oversized write should fail")
	}
}

func TestWriteIntoMissingFolderFails(t *testing.T) {
	err := (Files{}).WriteDocument(filepath.Join(t.TempDir(), "gone", "show.picta"), "{}")
	if err == nil || !strings.Contains(err.Error(), "folder no longer exists") {
		t.Fatalf("got %v", err)
	}
}

func TestPathsExistRequiresSupportedRegularFiles(t *testing.T) {
	dir := t.TempDir()
	image := filepath.Join(dir, "a.png")
	text := filepath.Join(dir, "a.txt")
	folder := filepath.Join(dir, "folder.png")
	_ = os.WriteFile(image, []byte("x"), 0o644)
	_ = os.WriteFile(text, []byte("x"), 0o644)
	_ = os.Mkdir(folder, 0o755)
	got := (Files{}).PathsExist([]string{image, text, folder, filepath.Join(dir, "missing.png")})
	want := []bool{true, false, false, false}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("PathsExist = %v, want %v", got, want)
		}
	}
}

func TestAtomicReplaceKeepsOriginalOnFailure(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "original.picta")
	_ = os.WriteFile(path, []byte("keep me"), 0o644)
	err := atomicWriteWith(path, []byte("new"), func(string, string) error {
		return errors.New("injected replacement failure")
	})
	if err == nil {
		t.Fatal("expected failure")
	}
	if data, _ := os.ReadFile(path); string(data) != "keep me" {
		t.Fatalf("original changed: %q", data)
	}
	assertNoTemporaries(t, dir)
}

func TestAtomicReplaceLeavesNoTemporariesAndKeepsMode(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "team.pictateam")
	_ = os.WriteFile(path, []byte("old"), 0o640)
	if err := atomicWrite(path, []byte("new")); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(path)
	if string(data) != "new" {
		t.Fatalf("got %q", data)
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o640 && os.PathSeparator == '/' {
		t.Fatalf("mode = %v, want 0640", info.Mode().Perm())
	}
	assertNoTemporaries(t, dir)
}

func assertNoTemporaries(t *testing.T, dir string) {
	t.Helper()
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".picta-write-") {
			t.Fatalf("temporary file left behind: %s", entry.Name())
		}
	}
}

func TestStartupShowFindsAnExistingShow(t *testing.T) {
	dir := t.TempDir()
	show := filepath.Join(dir, "Game.picta")
	_ = os.WriteFile(show, []byte("{}"), 0o644)
	if got := startupShow([]string{"-flag", filepath.Join(dir, "missing.picta"), show}); got != show {
		t.Fatalf("got %q", got)
	}
	if got := startupShow([]string{"notes.txt"}); got != "" {
		t.Fatalf("got %q", got)
	}
}
