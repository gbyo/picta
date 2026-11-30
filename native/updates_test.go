package native

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestParseVersionAcceptsTagsWithAndWithoutV(t *testing.T) {
	a, ok1 := parseVersion("v1.2.3")
	b, ok2 := parseVersion(" 1.2.3 ")
	if !ok1 || !ok2 || a != b {
		t.Fatalf("%q %q", a, b)
	}
	for _, bad := range []string{"latest", "", "v1", "1.2"} {
		if _, ok := parseVersion(bad); ok {
			t.Errorf("%q should be rejected", bad)
		}
	}
}

func TestOffersOnlyStrictlyNewerReleases(t *testing.T) {
	v := func(s string) string { out, _ := parseVersion(s); return out }
	if !isNewer(v("1.1.0"), v("1.0.0")) || !isNewer(v("2.0.0"), v("1.9.9")) || !isNewer(v("1.10.0"), v("1.9.0")) {
		t.Fatal("newer not detected")
	}
	if isNewer(v("1.0.0"), v("1.0.0")) || isNewer(v("0.9.0"), v("1.0.0")) || isNewer(v("1.9.0"), v("1.10.0")) {
		t.Fatal("not newer reported as newer")
	}
	if isNewer(v("2.0.0-rc.1"), v("1.0.0")) {
		t.Fatal("prerelease offered")
	}
}

func TestEvaluateReleaseIgnoresDraftsAndPrereleases(t *testing.T) {
	base := UpdateStatus{CurrentVersion: "3.2.0"}
	if got := evaluateRelease("3.2.0", []byte(`{"tag_name":"v4.0.0","draft":true}`), base); got.Available {
		t.Fatal("draft offered")
	}
	if got := evaluateRelease("3.2.0", []byte(`{"tag_name":"v4.0.0","prerelease":true}`), base); got.Available {
		t.Fatal("prerelease offered")
	}
	got := evaluateRelease("3.2.0", []byte(`{"tag_name":"v4.0.0"}`), base)
	if !got.Available || got.LatestVersion == nil || *got.LatestVersion != "4.0.0" {
		t.Fatalf("got %+v", got)
	}
	if got := evaluateRelease("3.2.0", []byte(`not json`), base); got.Available || got.LatestVersion != nil {
		t.Fatal("garbage should mean unknown")
	}
}

func TestCheckNeverFails(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") != "Picta/3.2.0" {
			t.Errorf("user agent %q", r.Header.Get("User-Agent"))
		}
		_, _ = w.Write([]byte(`{"tag_name":"v3.3.0"}`))
	}))
	defer server.Close()
	updates := NewUpdates("3.2.0")
	updates.api = server.URL
	if got := updates.Check(context.Background()); !got.Available {
		t.Fatalf("got %+v", got)
	}

	updates.api = "http://127.0.0.1:1/unreachable"
	if got := updates.Check(context.Background()); got.Available || got.CurrentVersion != "3.2.0" || got.URL != releasesPage {
		t.Fatalf("offline: %+v", got)
	}
}
