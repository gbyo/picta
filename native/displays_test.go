package native

import (
	"strings"
	"testing"
)

func raw(name string, x, y, w, h int, scale float64) rawMonitor {
	return rawMonitor{Name: name, X: x, Y: y, Width: w, Height: h, Scale: scale}
}

func names(displays []DisplayInfo) string {
	parts := make([]string, len(displays))
	for i, d := range displays {
		parts[i] = *d.Name
	}
	return strings.Join(parts, ",")
}

func TestOrdersLeftToRightIncludingNegativeCoordinates(t *testing.T) {
	displays, _ := orderDisplays([]rawMonitor{
		raw("Right", 2560, 0, 1920, 1080, 1),
		raw("Left", -1920, 0, 1920, 1080, 1),
		raw("Middle", 0, 0, 2560, 1440, 1),
	})
	if names(displays) != "Left,Middle,Right" || displays[0].Index != 1 || displays[2].Index != 3 {
		t.Fatalf("got %s", names(displays))
	}
}

func TestOrdersStackedDisplaysTopToBottom(t *testing.T) {
	displays, _ := orderDisplays([]rawMonitor{
		raw("Below", 0, 1080, 1920, 1080, 1),
		raw("Above", 0, -1080, 1920, 1080, 1),
		raw("Origin", 0, 0, 1920, 1080, 1),
	})
	if names(displays) != "Above,Origin,Below" {
		t.Fatalf("got %s", names(displays))
	}
}

func TestOrderingIsIndependentOfEnumerationOrder(t *testing.T) {
	a, _ := orderDisplays([]rawMonitor{raw("A", 0, 0, 1920, 1080, 1), raw("B", 1920, 0, 960, 540, 2)})
	b, _ := orderDisplays([]rawMonitor{raw("B", 1920, 0, 960, 540, 2), raw("A", 0, 0, 1920, 1080, 1)})
	for i := range a {
		if a[i].ID != b[i].ID || a[i].Index != b[i].Index {
			t.Fatalf("%v != %v", a, b)
		}
	}
}

func TestIdenticalMonitorsGetDistinctIDs(t *testing.T) {
	displays, _ := orderDisplays([]rawMonitor{
		raw("Samsung TV", 0, 0, 1920, 1080, 1),
		raw("Samsung TV", 1920, 0, 1920, 1080, 1),
	})
	if displays[0].ID == displays[1].ID {
		t.Fatal("ids collide")
	}
	if !strings.HasPrefix(displays[0].ID, "Samsung TV|1920x1080@1.0000#") {
		t.Fatalf("id %q", displays[0].ID)
	}
}

func TestReportsPhysicalPixelsFromLogicalGeometry(t *testing.T) {
	displays, _ := orderDisplays([]rawMonitor{raw("HiDPI", 1280, 0, 1280, 720, 1.5)})
	d := displays[0]
	if d.Width != 1920 || d.Height != 1080 || d.X != 1920 || d.ScaleFactor != 1.5 {
		t.Fatalf("got %+v", d)
	}
}

func TestConnectorIsPartOfIdentity(t *testing.T) {
	a := rawMonitor{Connector: "HDMI-1", Name: "TV", Width: 1920, Height: 1080, Scale: 1}
	b := a
	b.Connector = "DP-2"
	b.X = 1920
	displays, _ := orderDisplays([]rawMonitor{a, b})
	if !strings.HasPrefix(displays[0].ID, "HDMI-1:TV|") || !strings.HasPrefix(displays[1].ID, "DP-2:TV|") {
		t.Fatalf("ids %q %q", displays[0].ID, displays[1].ID)
	}
}

func TestUnnamedMonitorsStillGetIDs(t *testing.T) {
	displays, _ := orderDisplays([]rawMonitor{{Width: 1280, Height: 720, Scale: 1, IsPrimary: true}})
	if displays[0].ID != "|1280x720@1.0000#0" || displays[0].Name != nil || !displays[0].IsPrimary {
		t.Fatalf("got %+v", displays[0])
	}
}

func TestFindDisplayReturnsTheMatchingMonitor(t *testing.T) {
	monitors := []rawMonitor{raw("A", 0, 0, 1920, 1080, 1), raw("B", 1920, 0, 1920, 1080, 1)}
	displays, _ := orderDisplays(monitors)
	display, monitor, ok := findDisplay(monitors, displays[1].ID)
	if !ok || *display.Name != "B" || monitor.Name != "B" {
		t.Fatalf("got %+v %+v %v", display, monitor, ok)
	}
	if _, _, ok := findDisplay(monitors, "gone#0"); ok {
		t.Fatal("unknown id should not match")
	}
}

func TestSameMonitorPrefersConnectors(t *testing.T) {
	want := rawMonitor{Connector: "HDMI-1", X: 0, Y: 0, Width: 1920, Height: 1080}
	if !sameMonitor(want, rawMonitor{Connector: "HDMI-1", X: 10}) {
		t.Fatal("same connector should match")
	}
	if sameMonitor(want, rawMonitor{Connector: "DP-1", X: 0, Y: 0, Width: 1920, Height: 1080}) {
		t.Fatal("different connector must not match even with equal geometry")
	}
	if !sameMonitor(rawMonitor{X: 5, Y: 6, Width: 7, Height: 8}, rawMonitor{X: 5, Y: 6, Width: 7, Height: 8}) {
		t.Fatal("equal geometry without connectors should match")
	}
	if sameMonitor(rawMonitor{X: 0, Width: 10, Height: 10}, rawMonitor{X: 1, Width: 10, Height: 10}) {
		t.Fatal("different geometry must not match")
	}
}
