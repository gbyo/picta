package native

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFile(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestBeginCreatesFreshFoldersAndNeverReusesOne(t *testing.T) {
	parent := t.TempDir()
	exports := NewExports()
	first, err := exports.Begin(parent, "Game Export")
	if err != nil {
		t.Fatal(err)
	}
	second, err := exports.Begin(parent, "Game Export")
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(first) != "Game Export" || filepath.Base(second) != "Game Export 2" {
		t.Fatalf("got %q and %q", first, second)
	}
}

func TestBeginRefusesBadParentsAndNames(t *testing.T) {
	exports := NewExports()
	parent := t.TempDir()
	if _, err := exports.Begin("relative", "x"); err == nil {
		t.Fatal("relative parent should fail")
	}
	if _, err := exports.Begin(filepath.Join(parent, "gone"), "x"); err == nil {
		t.Fatal("missing parent should fail")
	}
	for _, name := range []string{"", ".", "..", "a/b", `a\b`, "a:b", "end.", "end ", "bad\x01"} {
		if _, err := exports.Begin(parent, name); err == nil {
			t.Errorf("name %q should be refused", name)
		}
	}
	entries, _ := os.ReadDir(parent)
	if len(entries) != 0 {
		t.Fatalf("a refused name created %d entries", len(entries))
	}
}

func TestCopyWritesMediaIntoTheExportOnly(t *testing.T) {
	source := t.TempDir()
	parent := t.TempDir()
	image := filepath.Join(source, "Logo.PNG")
	writeFile(t, image, []byte("png bytes"))
	exports := NewExports()
	root, err := exports.Begin(parent, "Export")
	if err != nil {
		t.Fatal(err)
	}
	to := filepath.Join(root, "Team", "Logo.PNG")
	written, err := exports.Copy(image, to)
	if err != nil || written != int64(len("png bytes")) {
		t.Fatalf("copy: %d %v", written, err)
	}
	if data, _ := os.ReadFile(to); !bytes.Equal(data, []byte("png bytes")) {
		t.Fatalf("copied %q", data)
	}
	if data, _ := os.ReadFile(image); string(data) != "png bytes" {
		t.Fatal("the original changed")
	}
	entries, _ := os.ReadDir(filepath.Dir(to))
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".picta-write-") {
			t.Fatalf("temporary file left behind: %s", entry.Name())
		}
	}
}

func TestCopyRefusesAnythingOutsideTheModel(t *testing.T) {
	source := t.TempDir()
	parent := t.TempDir()
	elsewhere := t.TempDir()
	exports := NewExports()
	root, err := exports.Begin(parent, "Export")
	if err != nil {
		t.Fatal(err)
	}
	image := filepath.Join(source, "a.png")
	video := filepath.Join(source, "clip.mp4")
	text := filepath.Join(source, "notes.txt")
	show := filepath.Join(source, "game.picta")
	for _, path := range []string{image, video, text, show} {
		writeFile(t, path, []byte("x"))
	}
	existing := filepath.Join(root, "taken.png")
	writeFile(t, existing, []byte("keep"))

	cases := map[string][2]string{
		"relative source":            {"a.png", filepath.Join(root, "a.png")},
		"relative destination":       {image, "a.png"},
		"unsupported source":         {text, filepath.Join(root, "notes.txt")},
		"document source":            {show, filepath.Join(root, "game.picta")},
		"changed type":               {image, filepath.Join(root, "a.mp4")},
		"outside any export":         {image, filepath.Join(elsewhere, "a.png")},
		"the export folder itself":   {image, root},
		"parent escape":              {image, filepath.Join(root, "..", "a.png")},
		"sibling with the same name": {image, root + "-other" + string(filepath.Separator) + "a.png"},
		"missing source":             {filepath.Join(source, "gone.png"), filepath.Join(root, "gone.png")},
		"existing destination":       {image, existing},
		"reserved name":              {image, filepath.Join(root, "bad:name.png")},
	}
	for name, paths := range cases {
		if _, err := exports.Copy(paths[0], paths[1]); err == nil {
			t.Errorf("%s: expected a refusal", name)
		}
	}
	if data, _ := os.ReadFile(existing); string(data) != "keep" {
		t.Fatal("an existing file was replaced")
	}
	if _, err := os.Stat(filepath.Join(elsewhere, "a.png")); err == nil {
		t.Fatal("wrote outside the export")
	}
}

func TestCopyRefusesAFolderNamedLikeMedia(t *testing.T) {
	source := t.TempDir()
	parent := t.TempDir()
	folder := filepath.Join(source, "folder.png")
	if err := os.Mkdir(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	exports := NewExports()
	root, _ := exports.Begin(parent, "Export")
	if _, err := exports.Copy(folder, filepath.Join(root, "folder.png")); err == nil {
		t.Fatal("a folder is not a media file")
	}
}

func TestAtomicCopyLeavesNothingWhenThePlacementFails(t *testing.T) {
	source := t.TempDir()
	dest := t.TempDir()
	from := filepath.Join(source, "a.png")
	writeFile(t, from, []byte("data"))
	to := filepath.Join(dest, "a.png")
	_, err := atomicCopy(from, to, func(string, string) error { return errors.New("injected") })
	if err == nil {
		t.Fatal("expected a failure")
	}
	entries, _ := os.ReadDir(dest)
	if len(entries) != 0 {
		t.Fatalf("left behind %d entries", len(entries))
	}
}
