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
	"net/http"
	"os"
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
video.muted = params.get('muted') !== '0';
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
		media.ServeHTTP(w, r)
	})
}

func TestMain(m *testing.M) {
	app := application.New(application.Options{
		Name: "picta-integration",
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(fstest.MapFS{
				"index.html":   {Data: []byte("<!doctype html><title>ok</title>")},
				"probe.html":   {Data: []byte(probePage)},
				"image.html":   {Data: []byte(imagePage)},
				"blank.html":   {Data: []byte("<!doctype html><title>blank</title>")},
				"present.html": {Data: []byte("<!doctype html><body style='background:#000'>")},
			}),
			Middleware: integrationMiddleware,
		},
	})
	integrationMedia.onRequest = func(r *http.Request) {
		if os.Getenv("PICTA_TRACE_MEDIA") != "" {
			println("media", r.Method, r.URL.Path, "range="+r.Header.Get("Range"))
		}
		if r.Header.Get("Range") != "" {
			rangeMu.Lock()
			rangeResponses++
			rangeMu.Unlock()
		}
	}
	if err := integrationMedia.startLoopback(); err != nil {
		panic(err)
	}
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

func probe(t *testing.T, page, path string, query ...string) map[string]any {
	t.Helper()
	urls, err := integrationMedia.Allow([]string{path})
	if err != nil {
		t.Fatal(err)
	}
	window := application.Get().Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "probe", Width: 640, Height: 360, URL: "/blank.html",
	})
	defer window.Close()
	// As the presentation window does: allow audible autoplay, then load.
	application.InvokeSync(func() { allowAudiblePlayback(window, false) })
	window.SetURL("/" + page + "?src=" + urls[path] + strings.Join(query, ""))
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
		// Small clips are fetched whole; Range semantics are unit tested.
		t.Logf("%s: %d Range requests", path, ranged)
	}
}

// Player intro videos play with sound. A webview autoplay policy or a broken
// audio sink would make them fail where the muted rotation works.
func TestIntegrationVideoPlaysWithSound(t *testing.T) {
	paths := strings.Fields(os.Getenv("PICTA_TEST_VIDEOS"))
	if len(paths) == 0 {
		t.Skip("PICTA_TEST_VIDEOS not set")
	}
	report := probe(t, "probe.html", paths[0], "&muted=0")
	t.Logf("%s unmuted: %v", paths[0], report)
	if report["ok"] != true {
		t.Errorf("%s did not play with sound: %v", paths[0], report)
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
