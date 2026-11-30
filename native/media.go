package native

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// Media lets the webviews load local images and videos the operator chose,
// and nothing else.
//
// The frontend registers absolute paths with Allow and receives an opaque URL
// for each. Requests for /picta-media/<token>.<ext> are answered from the
// registered file with proper Range support, which is what lets WebKitGTK and
// GStreamer seek. Unknown tokens, unsupported types, folders and missing or
// unreadable files are refused; the URL never carries the path itself.
//
// WebKitGTK hands media URLs to GStreamer, which cannot open a custom scheme
// such as wails://, so on Linux videos fail to load through the scheme
// handler. There, startLoopback also serves the very same handler on a random
// port of 127.0.0.1 and Allow returns absolute URLs to it. That listener
// serves nothing but unguessable media tokens, never the app UI.
type Media struct {
	mu      sync.RWMutex
	byPath  map[string]string
	byToken map[string]string
	base    string // "http://127.0.0.1:port" when the loopback server runs
	server  *http.Server

	onRequest func(*http.Request) // tests only
}

// MediaPrefix is the URL path the media handler owns.
const MediaPrefix = "/picta-media/"

var mediaTypes = map[string]string{
	"png":  "image/png",
	"jpg":  "image/jpeg",
	"jpeg": "image/jpeg",
	"webp": "image/webp",
	"mp4":  "video/mp4",
	"webm": "video/webm",
}

func NewMedia() *Media {
	return &Media{byPath: map[string]string{}, byToken: map[string]string{}}
}

// Allow registers supported local media files and returns their URLs, keyed
// by the path given. A path keeps the same URL for the whole run. Any
// unsupported or relative path rejects the whole call, so a bad entry is
// reported rather than rendering as nothing.
func (m *Media) Allow(paths []string) (map[string]string, error) {
	for _, path := range paths {
		if !filepath.IsAbs(path) {
			return nil, fmt.Errorf("%s is not an absolute path.", filepath.Base(path))
		}
		if !isMediaPath(path) {
			return nil, fmt.Errorf("%s is not a supported local media type.", filepath.Base(path))
		}
	}
	urls := make(map[string]string, len(paths))
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, path := range paths {
		clean := filepath.Clean(path)
		token, ok := m.byPath[clean]
		if !ok {
			token = newToken()
			m.byPath[clean] = token
			m.byToken[token] = clean
		}
		urls[path] = m.base + MediaPrefix + token + "." + extensionOf(clean)
	}
	return urls, nil
}

// startLoopback serves media on a random port of 127.0.0.1. It must be called
// before Allow so that every URL handed out is absolute.
func (m *Media) startLoopback() error {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	host := listener.Addr().String()
	mux := http.NewServeMux()
	mux.HandleFunc(MediaPrefix, func(w http.ResponseWriter, r *http.Request) {
		// Refuse any Host that is not this exact listener, so a web page cannot
		// reach it through a DNS name that resolves to 127.0.0.1.
		if r.Host != host {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		m.serve(w, r)
	})
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	m.mu.Lock()
	m.base = "http://" + host
	m.server = server
	m.mu.Unlock()
	go func() { _ = server.Serve(listener) }()
	return nil
}

// closeLoopback stops the loopback server, if any.
func (m *Media) closeLoopback() {
	m.mu.Lock()
	server := m.server
	m.server = nil
	m.mu.Unlock()
	if server != nil {
		_ = server.Close()
	}
}

func (m *Media) lookup(token string) (string, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	path, ok := m.byToken[token]
	return path, ok
}

// middleware serves media requests and passes everything else on. It is
// unexported so the binding generator does not offer it to the frontend.
func (m *Media) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, MediaPrefix) {
			m.serve(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (m *Media) serve(w http.ResponseWriter, r *http.Request) {
	if m.onRequest != nil {
		m.onRequest(r)
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, MediaPrefix)
	token, ext, ok := strings.Cut(name, ".")
	if !ok || !validToken(token) {
		http.Error(w, "invalid media reference", http.StatusBadRequest)
		return
	}
	path, known := m.lookup(token)
	if !known || extensionOf(path) != strings.ToLower(ext) {
		http.Error(w, "unknown media reference", http.StatusNotFound)
		return
	}
	contentType, supported := mediaTypes[extensionOf(path)]
	if !supported {
		http.Error(w, "unsupported media type", http.StatusUnsupportedMediaType)
		return
	}

	file, err := os.Open(path)
	if err != nil {
		writeFileError(w, err)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		writeFileError(w, err)
		return
	}
	if !info.Mode().IsRegular() {
		http.Error(w, "not a file", http.StatusNotFound)
		return
	}

	header := w.Header()
	header.Set("Content-Type", contentType)
	header.Set("X-Content-Type-Options", "nosniff")
	// Files are replaced in place between games; revalidate rather than cache.
	header.Set("Cache-Control", "no-cache")
	// ServeContent handles Range, 206 Partial Content, 416, If-Range,
	// Accept-Ranges and Content-Length.
	http.ServeContent(w, r, "", info.ModTime(), file)
}

func writeFileError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		http.Error(w, "media file is missing", http.StatusNotFound)
	case errors.Is(err, fs.ErrPermission):
		http.Error(w, "media file is not readable", http.StatusForbidden)
	default:
		http.Error(w, "media file could not be opened", http.StatusInternalServerError)
	}
}

func extensionOf(path string) string {
	return strings.TrimPrefix(strings.ToLower(filepath.Ext(path)), ".")
}

func newToken() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("picta: no secure random source: " + err.Error())
	}
	return hex.EncodeToString(b[:])
}

func validToken(token string) bool {
	if len(token) != 32 {
		return false
	}
	_, err := hex.DecodeString(token)
	return err == nil
}

// loopbackMedia is true where the webview's media stack cannot open custom
// URL schemes (WebKitGTK + GStreamer).
const loopbackMedia = runtime.GOOS == "linux"
