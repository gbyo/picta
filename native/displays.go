package native

import (
	"fmt"
	"math"
	"sort"
	"strings"
)

// DisplayInfo matches `DisplayInfo` in src/core/monitors.ts. Sizes and
// positions are physical pixels, which is what operators recognise
// ("1920 × 1080") and what saved display hints compare against.
type DisplayInfo struct {
	// ID is stable within one enumeration and derived from the monitor's own
	// attributes, never from its position in the OS list, which reshuffles
	// the moment a cable is unplugged.
	ID          string  `json:"id"`
	Index       int     `json:"index"`
	Name        *string `json:"name"`
	Width       int     `json:"width"`
	Height      int     `json:"height"`
	X           int     `json:"x"`
	Y           int     `json:"y"`
	ScaleFactor float64 `json:"scaleFactor"`
	IsPrimary   bool    `json:"isPrimary"`
}

// rawMonitor is what a platform reports before ordering and naming.
type rawMonitor struct {
	// Connector is the output's stable port name on Linux (HDMI-1, DP-2);
	// empty where the platform has none.
	Connector string
	Name      string
	// Logical geometry, as the window system reports it.
	X, Y, Width, Height int
	Scale               float64
	IsPrimary           bool
	// Handle lets the platform code find the monitor again. Never serialised.
	Handle string
}

func (m rawMonitor) physicalRect() (x, y, width, height int) {
	scale := m.Scale
	if scale <= 0 {
		scale = 1
	}
	round := func(v int) int { return int(math.Round(float64(v) * scale)) }
	return round(m.X), round(m.Y), round(m.Width), round(m.Height)
}

func (m rawMonitor) fingerprint() string {
	_, _, width, height := m.physicalRect()
	label := strings.TrimSpace(m.Name)
	if m.Connector != "" {
		label = m.Connector + ":" + label
	}
	return fmt.Sprintf("%s|%dx%d@%.4f", label, width, height, m.Scale)
}

// orderDisplays numbers monitors left to right, then top to bottom, then by
// name, so "Display 2" keeps meaning the same screen while nothing is plugged
// or unplugged. Identical monitors get distinct ids through an ordinal.
func orderDisplays(monitors []rawMonitor) ([]DisplayInfo, []rawMonitor) {
	sorted := append([]rawMonitor(nil), monitors...)
	sort.SliceStable(sorted, func(i, j int) bool {
		a, b := sorted[i], sorted[j]
		ax, ay, aw, ah := a.physicalRect()
		bx, by, bw, bh := b.physicalRect()
		switch {
		case ax != bx:
			return ax < bx
		case ay != by:
			return ay < by
		case a.Connector != b.Connector:
			return a.Connector < b.Connector
		case a.Name != b.Name:
			return a.Name < b.Name
		case aw != bw:
			return aw < bw
		default:
			return ah < bh
		}
	})
	seen := map[string]int{}
	displays := make([]DisplayInfo, len(sorted))
	for i, m := range sorted {
		fingerprint := m.fingerprint()
		ordinal := seen[fingerprint]
		seen[fingerprint] = ordinal + 1
		x, y, width, height := m.physicalRect()
		var name *string
		if trimmed := strings.TrimSpace(m.Name); trimmed != "" {
			name = &trimmed
		}
		displays[i] = DisplayInfo{
			ID:          fmt.Sprintf("%s#%d", fingerprint, ordinal),
			Index:       i + 1,
			Name:        name,
			Width:       width,
			Height:      height,
			X:           x,
			Y:           y,
			ScaleFactor: m.Scale,
			IsPrimary:   m.IsPrimary,
		}
	}
	return displays, sorted
}

// findDisplay returns the monitor currently carrying the display id.
func findDisplay(monitors []rawMonitor, id string) (DisplayInfo, rawMonitor, bool) {
	displays, sorted := orderDisplays(monitors)
	for i, display := range displays {
		if display.ID == id {
			return display, sorted[i], true
		}
	}
	return DisplayInfo{}, rawMonitor{}, false
}

// sameMonitor decides whether the monitor a window landed on is the one that
// was requested. A connector match is decisive where connectors exist;
// otherwise the logical rectangle must match exactly.
func sameMonitor(want, got rawMonitor) bool {
	if want.Connector != "" && got.Connector != "" {
		return want.Connector == got.Connector
	}
	return want.X == got.X && want.Y == got.Y && want.Width == got.Width && want.Height == got.Height
}

// Displays enumerates monitors and runs Identify Displays.
type Displays struct {
	platform displayPlatform
	identify *identifier
}

// List returns the monitors attached right now.
func (d *Displays) List() ([]DisplayInfo, error) {
	monitors, err := d.platform.monitors()
	if err != nil {
		return nil, err
	}
	displays, _ := orderDisplays(monitors)
	return displays, nil
}

// Identify shows each display's number on it for about two seconds.
func (d *Displays) Identify() error {
	monitors, err := d.platform.monitors()
	if err != nil {
		return err
	}
	displays, sorted := orderDisplays(monitors)
	return d.identify.show(displays, sorted)
}

func joinNonEmpty(parts ...string) string {
	kept := parts[:0:0]
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			kept = append(kept, trimmed)
		}
	}
	return strings.Join(kept, " ")
}
