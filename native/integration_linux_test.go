//go:build linux && integration

// Integration checks against the real GTK4 / WebKitGTK / GStreamer stack.
// They need a display server and are run by tools/linux-dev/integration.sh:
//
//	go test -tags integration -run Integration ./native/
//
// TestMain runs the Wails application on the main thread (GTK requires it)
// and the tests on another goroutine.
package native

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

var (
	integrationMedia   = NewMedia()
	integrationReports = make(chan map[string]any, 16)
	rangeMu            sync.Mutex
	rangeResponses     int
)

const probePage = `<!doctype html><meta charset="utf-8"><body style="background:#000">
<script>
const params = new URLSearchParams(location.search);
const report = (o) => fetch('/report', { method: 'POST', body: JSON.stringify(o) });
const video = document.createElement('video');
video.muted = true;
video.preload = 'auto';
const timer = setTimeout(() => report({ ok: false, stage: 'timeout', readyState: video.readyState, error: video.error && video.error.code }), 20000);
const fail = (stage, detail) => { clearTimeout(timer); report({ ok: false, stage, detail: String(detail) }); };
video.addEventListener('error', () => fail('error', video.error && (video.error.code + ' ' + video.error.message)));
video.addEventListener('loadedmetadata', async () => {
  try {
    await video.play();
    await new Promise((r) => video.addEventListener('timeupdate', r, { once: true }));
    const target = video.duration * 0.7;
    video.currentTime = target;
    await new Promise((r) => video.addEventListener('seeked', r, { once: true }));
    await new Promise((r) => video.addEventListener('timeupdate', r, { once: true }));
    clearTimeout(timer);
    report({ ok: Math.abs(video.currentTime - target) < 1.5, duration: video.duration, target, at: video.currentTime, width: video.videoWidth, height: video.videoHeight });
  } catch (e) { fail('play', e); }
}, { once: true });
video.src = params.get('src');
document.body.append(video);
</script>`

const imagePage = `<!doctype html><meta charset="utf-8"><body>
<script>
const image = new Image();
image.onload = () => image.decode().then(() => fetch('/report', { method: 'POST', body: JSON.stringify({ ok: true, width: image.naturalWidth }) }));
image.onerror = () => fetch('/report', { method: 'POST', body: JSON.stringify({ ok: false }) });
image.src = new URLSearchParams(location.search).get('src');
</script>`

func integrationMiddleware(next http.Handler) http.Handler {
	media := integrationMedia.middleware(next)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/report" {
			body, _ := io.ReadAll(r.Body)
			var report map[string]any
			_ = json.Unmarshal(body, &report)
			integrationReports <- report
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if !strings.HasPrefix(r.URL.Path, MediaPrefix) {
			next.ServeHTTP(w, r)
			return
		}
		if r.Header.Get("Range") != "" {
			rangeMu.Lock()
			rangeResponses++
			rangeMu.Unlock()
		}
		recorder := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		switch os.Getenv("PICTA_EXPERIMENT") {
		case "strip-range":
			r.Header.Del("Range")
		case "strip-range-no-accept":
			r.Header.Del("Range")
			recorder.drop = []string{"Accept-Ranges"}
		case "range-no-length":
			recorder.drop = []string{"Content-Length"}
		case "range-no-accept":
			recorder.drop = []string{"Accept-Ranges"}
		}
		media.ServeHTTP(recorder, r)
		if os.Getenv("PICTA_TRACE_MEDIA") != "" {
			println("media", r.Method, r.URL.Path, "range="+r.Header.Get("Range"), "->", recorder.status, recorder.Header().Get("Content-Range"), recorder.Header().Get("Content-Length"))
		}
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
	drop   []string
	wrote  bool
}

func (r *statusRecorder) Write(b []byte) (int, error) {
	if !r.wrote {
		r.WriteHeader(http.StatusOK)
	}
	return r.ResponseWriter.Write(b)
}

func (r *statusRecorder) WriteHeader(status int) {
	if r.wrote {
		return
	}
	r.wrote = true
	for _, name := range r.drop {
		r.Header().Del(name)
	}
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

func TestMain(m *testing.M) {
	app := application.New(application.Options{
		Name: "picta-integration",
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(fstest.MapFS{
				"index.html":   {Data: []byte("<!doctype html><title>ok</title>")},
				"probe.html":   {Data: []byte(probePage)},
				"image.html":   {Data: []byte(imagePage)},
				"present.html": {Data: []byte("<!doctype html><body style='background:#000'>")},
			}),
			Middleware: integrationMiddleware,
		},
	})
	started := make(chan struct{})
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		close(started)
	})
	code := 1
	go func() {
		<-started
		code = m.Run()
		app.Quit()
	}()
	if err := app.Run(); err != nil {
		os.Exit(2)
	}
	os.Exit(code)
}

func awaitReport(t *testing.T) map[string]any {
	t.Helper()
	select {
	case report := <-integrationReports:
		return report
	case <-time.After(30 * time.Second):
		t.Fatal("no report from the webview")
		return nil
	}
}

func probe(t *testing.T, page, path string) map[string]any {
	t.Helper()
	urls, err := integrationMedia.Allow([]string{path})
	if err != nil {
		t.Fatal(err)
	}
	window := application.Get().Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "probe", Width: 640, Height: 360,
		URL: "/" + page + "?src=" + urls[path],
	})
	defer window.Close()
	return awaitReport(t)
}

// Every file in PICTA_TEST_VIDEOS must load, play and seek in WebKitGTK
// through the media handler.
func TestIntegrationVideoPlaysAndSeeks(t *testing.T) {
	paths := strings.Fields(os.Getenv("PICTA_TEST_VIDEOS"))
	if len(paths) == 0 {
		t.Skip("PICTA_TEST_VIDEOS not set")
	}
	for _, path := range paths {
		rangeMu.Lock()
		rangeResponses = 0
		rangeMu.Unlock()
		report := probe(t, "probe.html", path)
		t.Logf("%s: %v", path, report)
		if report["ok"] != true {
			t.Errorf("%s did not play and seek: %v", path, report)
		}
		rangeMu.Lock()
		ranged := rangeResponses
		rangeMu.Unlock()
		if ranged == 0 {
			t.Errorf("%s: WebKit made no Range requests", path)
		}
	}
}

func TestIntegrationImageDecodes(t *testing.T) {
	path := os.Getenv("PICTA_TEST_IMAGE")
	if path == "" {
		t.Skip("PICTA_TEST_IMAGE not set")
	}
	if report := probe(t, "image.html", path); report["ok"] != true {
		t.Fatalf("image did not decode: %v", report)
	}
}

// With two outputs, the presentation must land fullscreen on the requested
// one, and be closed and reported when that output disappears.
func TestIntegrationPresentationPlacement(t *testing.T) {
	platform := newDisplayPlatform()
	monitors, err := platform.monitors()
	if err != nil {
		t.Fatal(err)
	}
	displays, sorted := orderDisplays(monitors)
	for i, d := range displays {
		t.Logf("display %d: %s connector=%q %dx%d+%d+%d scale=%v", d.Index, d.ID, sorted[i].Connector, d.Width, d.Height, d.X, d.Y, d.ScaleFactor)
	}
	if len(displays) < 2 {
		t.Skip("needs two displays")
	}
	presentation := &Presentation{platform: platform}
	for _, target := range displays {
		if _, err := presentation.Prepare(target.ID); err != nil {
			t.Fatalf("prepare %s: %v", target.ID, err)
		}
		shown, err := presentation.Show(target.ID)
		if err != nil {
			t.Fatalf("show %s: %v", target.ID, err)
		}
		got, settled := platform.monitorOf(presentation.window)
		_, want, _ := findDisplay(monitors, target.ID)
		if !settled || !sameMonitor(want, got) {
			t.Fatalf("presentation for %s is on %+v (settled=%v)", shown.ID, got, settled)
		}
		presentation.Close()
	}
}

// Diagnostic baseline: the same files served by a plain loopback HTTP server
// (test only; the app never does this). If this plays and the media handler
// does not, the fault is in the scheme transport, not in codecs.
func TestIntegrationVideoOverPlainHTTPBaseline(t *testing.T) {
	paths := strings.Fields(os.Getenv("PICTA_TEST_VIDEOS"))
	if len(paths) == 0 {
		t.Skip("PICTA_TEST_VIDEOS not set")
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		http.ServeFile(w, r, filepath.Join("/", r.URL.Path))
	})}
	go server.Serve(listener)
	defer server.Close()
	for _, path := range paths {
		window := application.Get().Window.NewWithOptions(application.WebviewWindowOptions{
			Title: "baseline", Width: 640, Height: 360,
			URL: "/probe.html?src=http://" + listener.Addr().String() + path,
		})
		report := awaitReport(t)
		window.Close()
		t.Logf("baseline %s: %v", path, report)
	}
}
