//go:build linux && cgo && !gtk3

package native

/*
#cgo pkg-config: gtk4
#include <gtk/gtk.h>
#include <stdlib.h>

static GdkDisplay *picta_display(void) { return gdk_display_get_default(); }

static guint picta_monitor_count(GdkDisplay *display) {
	return g_list_model_get_n_items(gdk_display_get_monitors(display));
}

// Returns a new reference; the caller unrefs it.
static GdkMonitor *picta_monitor_at(GdkDisplay *display, guint index) {
	return GDK_MONITOR(g_list_model_get_item(gdk_display_get_monitors(display), index));
}

static void picta_unref(gpointer object) { g_object_unref(object); }

static const char *picta_or_empty(const char *value) { return value ? value : ""; }

// The monitor a mapped window is on, or NULL before it has a surface.
static GdkMonitor *picta_window_monitor(GtkWindow *window) {
	GtkNative *native = GTK_NATIVE(window);
	GdkSurface *surface = gtk_native_get_surface(native);
	if (surface == NULL || !gdk_surface_get_mapped(surface)) return NULL;
	return gdk_display_get_monitor_at_surface(gtk_widget_get_display(GTK_WIDGET(window)), surface);
}
*/
import "C"

import (
	"errors"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// gtkDisplays is the Linux display platform. GTK4 cannot position windows
// (and Wayland forbids it outright), so a window is put on a monitor by
// asking for fullscreen on that monitor before it is first shown — which GTK
// honours on both X11 and Wayland — and then checking where it landed.
type gtkDisplays struct{}

func newDisplayPlatform() displayPlatform { return gtkDisplays{} }

func describeMonitor(monitor *C.GdkMonitor) rawMonitor {
	var geometry C.GdkRectangle
	C.gdk_monitor_get_geometry(monitor, &geometry)
	connector := C.GoString(C.picta_or_empty(C.gdk_monitor_get_connector(monitor)))
	name := C.GoString(C.picta_or_empty(C.gdk_monitor_get_description(monitor)))
	if name == "" {
		manufacturer := C.GoString(C.picta_or_empty(C.gdk_monitor_get_manufacturer(monitor)))
		model := C.GoString(C.picta_or_empty(C.gdk_monitor_get_model(monitor)))
		name = joinNonEmpty(manufacturer, model)
	}
	scale := float64(C.gdk_monitor_get_scale(monitor))
	return rawMonitor{
		Connector: connector,
		Name:      name,
		X:         int(geometry.x),
		Y:         int(geometry.y),
		Width:     int(geometry.width),
		Height:    int(geometry.height),
		Scale:     scale,
		// GTK4 has no primary monitor; the one at the origin is the closest.
		IsPrimary: geometry.x == 0 && geometry.y == 0,
	}
}

func listMonitorsOnMainThread() []rawMonitor {
	display := C.picta_display()
	if display == nil {
		return nil
	}
	count := C.picta_monitor_count(display)
	monitors := make([]rawMonitor, 0, int(count))
	for i := C.guint(0); i < count; i++ {
		monitor := C.picta_monitor_at(display, i)
		if monitor == nil {
			continue
		}
		monitors = append(monitors, describeMonitor(monitor))
		C.picta_unref(C.gpointer(monitor))
	}
	return monitors
}

func (gtkDisplays) monitors() ([]rawMonitor, error) {
	monitors := application.InvokeSyncWithResult(listMonitorsOnMainThread)
	if len(monitors) == 0 {
		return nil, errors.New("No displays were reported by the window system.")
	}
	return monitors, nil
}

func (gtkDisplays) place(window *application.WebviewWindow, target rawMonitor) error {
	handle := window.NativeWindow()
	if handle == nil {
		return errors.New("The output window is not available.")
	}
	return application.InvokeSyncWithResult(func() error {
		display := C.picta_display()
		if display == nil {
			return errors.New("No display connection.")
		}
		count := C.picta_monitor_count(display)
		for i := C.guint(0); i < count; i++ {
			monitor := C.picta_monitor_at(display, i)
			if monitor == nil {
				continue
			}
			matches := sameMonitor(target, describeMonitor(monitor))
			if matches {
				C.gtk_window_fullscreen_on_monitor((*C.GtkWindow)(handle), monitor)
			}
			C.picta_unref(C.gpointer(monitor))
			if matches {
				return nil
			}
		}
		return errors.New("That display is no longer connected.")
	})
}

func (gtkDisplays) monitorOf(window *application.WebviewWindow) (rawMonitor, bool) {
	handle := window.NativeWindow()
	if handle == nil {
		return rawMonitor{}, false
	}
	type result struct {
		monitor    rawMonitor
		ok         bool
		fullscreen bool
	}
	r := application.InvokeSyncWithResult(func() result {
		gtkWindow := (*C.GtkWindow)(handle)
		monitor := C.picta_window_monitor(gtkWindow)
		if monitor == nil {
			return result{}
		}
		return result{
			monitor:    describeMonitor(monitor),
			ok:         true,
			fullscreen: C.gtk_window_is_fullscreen(gtkWindow) != 0,
		}
	})
	// A window that is not yet fullscreen may still be on its way; treat it
	// as not placed so the caller keeps waiting or fails.
	return r.monitor, r.ok && r.fullscreen
}
