//go:build linux && cgo && !gtk3

package native

/*
#cgo pkg-config: gtk4 webkitgtk-6.0
#include <gtk/gtk.h>
#include <webkit/webkit.h>

static WebKitWebView *picta_find_webview(GtkWidget *widget) {
	if (widget == NULL) return NULL;
	if (WEBKIT_IS_WEB_VIEW(widget)) return WEBKIT_WEB_VIEW(widget);
	for (GtkWidget *child = gtk_widget_get_first_child(widget); child != NULL;
	     child = gtk_widget_get_next_sibling(child)) {
		WebKitWebView *found = picta_find_webview(child);
		if (found != NULL) return found;
	}
	return NULL;
}

static WebKitWebsitePolicies *picta_audible_policies = NULL;

static gboolean picta_decide_policy(WebKitWebView *view, WebKitPolicyDecision *decision,
                                    WebKitPolicyDecisionType type, gpointer data) {
	if (type != WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION) return FALSE;
	webkit_policy_decision_use_with_policies(decision, picta_audible_policies);
	return TRUE;
}

// Applies autoplay-with-sound to every navigation of the window's web view
// (the policy is construct-only on the view itself) and, when asked, reloads
// the current page so it takes effect. Returns -1 when there is no web view.
static int picta_allow_audible_playback(GtkWindow *window, gboolean reload) {
	WebKitWebView *view = picta_find_webview(GTK_WIDGET(window));
	if (view == NULL) return -1;
	if (picta_audible_policies == NULL)
		picta_audible_policies =
			webkit_website_policies_new_with_policies("autoplay", WEBKIT_AUTOPLAY_ALLOW, NULL);
	webkit_settings_set_media_playback_requires_user_gesture(webkit_web_view_get_settings(view), FALSE);
	if (g_object_get_data(G_OBJECT(view), "picta-audible") == NULL) {
		g_signal_connect(view, "decide-policy", G_CALLBACK(picta_decide_policy), NULL);
		g_object_set_data(G_OBJECT(view), "picta-audible", GINT_TO_POINTER(1));
	}
	if (reload && webkit_web_view_get_uri(view) != NULL) webkit_web_view_reload(view);
	return 0;
}
*/
import "C"

import (
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// allowAudiblePlayback lets a window's web view start media with sound
// without a click in that window. WebKitGTK defaults to autoplay without
// sound; the audience output never receives input, and player intro videos
// and lineup openers have sound. With reload, the page already loading is
// reloaded under the new policy. Must run on the GTK thread.
func allowAudiblePlayback(window *application.WebviewWindow, reload bool) bool {
	handle := window.NativeWindow()
	if handle == nil {
		return false
	}
	flag := C.gboolean(0)
	if reload {
		flag = 1
	}
	return C.picta_allow_audible_playback((*C.GtkWindow)(unsafe.Pointer(handle)), flag) == 0
}
