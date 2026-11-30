package native

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/mod/semver"
)

// Updates asks GitHub whether a newer Picta has been released. It never
// downloads or runs anything; replacing the executable stays a deliberate
// human act. The request is made here so the webview has no network access.
type Updates struct {
	Version string
	client  *http.Client
	api     string
}

const (
	releasesAPI       = "https://api.github.com/repos/gbyo/picta/releases/latest"
	releasesPage      = "https://github.com/gbyo/picta/releases/latest"
	updateTimeout     = 10 * time.Second
	maxReleaseBytes   = 256 << 10
	updateUserAgentID = "Picta/"
)

// UpdateStatus matches `UpdateStatus` in src/core/update.ts.
type UpdateStatus struct {
	Available      bool    `json:"available"`
	CurrentVersion string  `json:"currentVersion"`
	LatestVersion  *string `json:"latestVersion"`
	URL            string  `json:"url"`
}

func NewUpdates(version string) *Updates {
	return &Updates{
		Version: version,
		client:  &http.Client{Timeout: updateTimeout},
		api:     releasesAPI,
	}
}

// Check never fails: offline, blocked, rate-limited or unparseable all mean
// "no update known". A venue machine with no internet behaves as before.
func (u *Updates) Check(ctx context.Context) UpdateStatus {
	status := UpdateStatus{CurrentVersion: u.Version, URL: releasesPage}
	ctx, cancel := context.WithTimeout(ctx, updateTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, u.api, nil)
	if err != nil {
		return status
	}
	request.Header.Set("Accept", "application/vnd.github+json")
	request.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	request.Header.Set("User-Agent", updateUserAgentID+u.Version)
	response, err := u.client.Do(request)
	if err != nil {
		return status
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode > 299 {
		return status
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxReleaseBytes+1))
	if err != nil || len(body) > maxReleaseBytes {
		return status
	}
	return evaluateRelease(u.Version, body, status)
}

// OpenReleasesPage opens the one releases URL Picta knows. It takes no
// argument on purpose: the frontend cannot open an arbitrary URL.
func (u *Updates) OpenReleasesPage() error {
	return application.Get().Browser.OpenURL(releasesPage)
}

func evaluateRelease(current string, body []byte, status UpdateStatus) UpdateStatus {
	var release struct {
		TagName    string `json:"tag_name"`
		Draft      bool   `json:"draft"`
		Prerelease bool   `json:"prerelease"`
	}
	if json.Unmarshal(body, &release) != nil || release.Draft || release.Prerelease {
		return status
	}
	latest, ok := parseVersion(release.TagName)
	if !ok {
		return status
	}
	installed, ok := parseVersion(current)
	if !ok {
		return status
	}
	display := strings.TrimPrefix(latest, "v")
	status.LatestVersion = &display
	status.Available = isNewer(latest, installed)
	return status
}

// parseVersion accepts "1.2.3" or "v1.2.3" and returns the canonical "v1.2.3".
// Partial versions such as "v1" are rejected, as they were in earlier builds.
func parseVersion(text string) (string, bool) {
	trimmed := strings.TrimSpace(text)
	if !strings.HasPrefix(trimmed, "v") {
		trimmed = "v" + trimmed
	}
	if !semver.IsValid(trimmed) || strings.Count(strings.SplitN(trimmed, "-", 2)[0], ".") != 2 {
		return "", false
	}
	return semver.Canonical(trimmed), true
}

// isNewer offers only strictly newer, non-prerelease versions.
func isNewer(latest, current string) bool {
	return semver.Prerelease(latest) == "" && semver.Compare(latest, current) > 0
}
