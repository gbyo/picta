package native

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func mediaFixture(t *testing.T, name string, size int) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	data := make([]byte, size)
	for i := range data {
		data[i] = byte(i % 251)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func request(t *testing.T, m *Media, method, url string, header map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, url, nil)
	for k, v := range header {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	m.middleware(http.NotFoundHandler()).ServeHTTP(w, r)
	return w
}

func allowOne(t *testing.T, m *Media, path string) string {
	t.Helper()
	urls, err := m.Allow([]string{path})
	if err != nil {
		t.Fatal(err)
	}
	return urls[path]
}

func TestAllowReturnsOpaqueStableURLs(t *testing.T) {
	m := NewMedia()
	path := mediaFixture(t, "Avery Chen Intro.mp4", 10)
	url := allowOne(t, m, path)
	if !strings.HasPrefix(url, MediaPrefix) || strings.Contains(url, "Avery") || !strings.HasSuffix(url, ".mp4") {
		t.Fatalf("url %q should be opaque with the extension only", url)
	}
	if again := allowOne(t, m, path); again != url {
		t.Fatalf("url changed: %q then %q", url, again)
	}
}

func TestAllowRejectsUnsupportedAndRelativePaths(t *testing.T) {
	m := NewMedia()
	if _, err := m.Allow([]string{"/etc/passwd"}); err == nil {
		t.Fatal("unsupported type should be rejected")
	}
	if _, err := m.Allow([]string{"clip.mp4"}); err == nil {
		t.Fatal("relative path should be rejected")
	}
}

func TestServesFullFileWithTypeAndLength(t *testing.T) {
	m := NewMedia()
	url := allowOne(t, m, mediaFixture(t, "ad.png", 1000))
	w := request(t, m, http.MethodGet, url, nil)
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "image/png" || w.Header().Get("Content-Length") != "1000" || w.Header().Get("Accept-Ranges") != "bytes" {
		t.Fatalf("got %d %v", w.Code, w.Header())
	}
	if w.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing nosniff")
	}
}

func TestServesByteRangesForSeeking(t *testing.T) {
	m := NewMedia()
	path := mediaFixture(t, "clip.mp4", 5000)
	url := allowOne(t, m, path)
	w := request(t, m, http.MethodGet, url, map[string]string{"Range": "bytes=1000-1999"})
	if w.Code != http.StatusPartialContent {
		t.Fatalf("status %d", w.Code)
	}
	if got := w.Header().Get("Content-Range"); got != "bytes 1000-1999/5000" {
		t.Fatalf("Content-Range %q", got)
	}
	if w.Header().Get("Content-Length") != "1000" || w.Header().Get("Content-Type") != "video/mp4" {
		t.Fatalf("headers %v", w.Header())
	}
	data, _ := os.ReadFile(path)
	if w.Body.String() != string(data[1000:2000]) {
		t.Fatal("range body mismatch")
	}

	open := request(t, m, http.MethodGet, url, map[string]string{"Range": "bytes=4990-"})
	if open.Code != http.StatusPartialContent || open.Body.Len() != 10 {
		t.Fatalf("open-ended range: %d %d", open.Code, open.Body.Len())
	}
	bad := request(t, m, http.MethodGet, url, map[string]string{"Range": "bytes=9000-9999"})
	if bad.Code != http.StatusRequestedRangeNotSatisfiable {
		t.Fatalf("unsatisfiable range: %d", bad.Code)
	}
}

func TestHeadHasNoBody(t *testing.T) {
	m := NewMedia()
	url := allowOne(t, m, mediaFixture(t, "clip.webm", 300))
	w := request(t, m, http.MethodHead, url, nil)
	if w.Code != http.StatusOK || w.Body.Len() != 0 || w.Header().Get("Content-Type") != "video/webm" {
		t.Fatalf("got %d len %d", w.Code, w.Body.Len())
	}
}

func TestRefusesUnknownMalformedAndMismatchedReferences(t *testing.T) {
	m := NewMedia()
	url := allowOne(t, m, mediaFixture(t, "ad.jpg", 10))
	cases := map[string]int{
		MediaPrefix + "00000000000000000000000000000000.jpg": http.StatusNotFound,
		MediaPrefix + "not-a-token.jpg":                      http.StatusBadRequest,
		MediaPrefix + "../../etc/passwd":                     http.StatusBadRequest,
		strings.TrimSuffix(url, ".jpg") + ".mp4":             http.StatusNotFound,
	}
	for path, want := range cases {
		if got := request(t, m, http.MethodGet, path, nil).Code; got != want {
			t.Errorf("%s: got %d want %d", path, got, want)
		}
	}
	if got := request(t, m, http.MethodPost, url, nil).Code; got != http.StatusMethodNotAllowed {
		t.Errorf("POST: got %d", got)
	}
}

func TestMissingAndUnreadableFiles(t *testing.T) {
	m := NewMedia()
	path := mediaFixture(t, "gone.png", 10)
	url := allowOne(t, m, path)
	_ = os.Remove(path)
	if got := request(t, m, http.MethodGet, url, nil).Code; got != http.StatusNotFound {
		t.Fatalf("missing: %d", got)
	}

	if runtime.GOOS == "windows" {
		t.Skip("chmod cannot make a file unreadable on Windows")
	}
	if os.Getuid() == 0 {
		t.Skip("root can read anything")
	}
	locked := mediaFixture(t, "locked.png", 10)
	lockedURL := allowOne(t, m, locked)
	_ = os.Chmod(locked, 0)
	if got := request(t, m, http.MethodGet, lockedURL, nil).Code; got != http.StatusForbidden {
		t.Fatalf("unreadable: %d", got)
	}
}

func TestOtherRequestsPassThrough(t *testing.T) {
	m := NewMedia()
	if got := request(t, m, http.MethodGet, "/index.html", nil).Code; got != http.StatusNotFound {
		t.Fatalf("pass-through: %d", got)
	}
}

func TestLoopbackServesOnlyMediaToItsOwnHost(t *testing.T) {
	m := NewMedia()
	if err := m.startLoopback(); err != nil {
		t.Fatal(err)
	}
	defer m.closeLoopback()
	url := allowOne(t, m, mediaFixture(t, "clip.mp4", 5000))
	if !strings.HasPrefix(url, "http://127.0.0.1:") {
		t.Fatalf("url should be absolute on loopback, got %q", url)
	}

	get := func(url, host string, header map[string]string) *http.Response {
		t.Helper()
		req, _ := http.NewRequest(http.MethodGet, url, nil)
		if host != "" {
			req.Host = host
		}
		for k, v := range header {
			req.Header.Set(k, v)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp
	}

	if resp := get(url, "", map[string]string{"Range": "bytes=10-19"}); resp.StatusCode != http.StatusPartialContent {
		t.Errorf("range request: want 206, got %d", resp.StatusCode)
	}
	if resp := get(url, "evil.example:80", nil); resp.StatusCode != http.StatusForbidden {
		t.Errorf("foreign Host header: want 403, got %d", resp.StatusCode)
	}
	base := url[:strings.Index(url, MediaPrefix)]
	for _, path := range []string{"/", "/index.html", "/assets/app.js"} {
		if resp := get(base+path, "", nil); resp.StatusCode != http.StatusNotFound {
			t.Errorf("%s: loopback must not serve the app, got %d", path, resp.StatusCode)
		}
	}
	if resp := get(base+MediaPrefix+strings.Repeat("0", 32)+".mp4", "", nil); resp.StatusCode != http.StatusNotFound {
		t.Errorf("unknown token: want 404, got %d", resp.StatusCode)
	}
}
