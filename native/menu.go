package native

import (
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// buildMenu mirrors the controller's own workspace switcher and output
// controls, so the menu bar is a complete map of the app. Every item just
// tells the controller its id; the controller decides what that means.
func buildMenu(app *application.App, storage *Storage) *application.Menu {
	emit := func(id string) func(*application.Context) {
		return func(*application.Context) { app.Event.Emit(EventMenu, id) }
	}
	menu := app.Menu.New()
	isMac := runtime.GOOS == "darwin"

	checks := updateChecksEnabled(storage)
	var autoCheck *application.MenuItem
	addUpdateItems := func(m *application.Menu) {
		m.Add("Check for Updates…").OnClick(emit("check-updates"))
		autoCheck = m.AddCheckbox("Check for Updates Automatically", checks)
		autoCheck.OnClick(func(*application.Context) {
			if autoCheck.Checked() {
				app.Event.Emit(EventMenu, "update-checks-on")
			} else {
				app.Event.Emit(EventMenu, "update-checks-off")
			}
		})
	}

	if isMac {
		appMenu := menu.AddSubmenu("Picta")
		appMenu.AddRole(application.About)
		appMenu.AddSeparator()
		addUpdateItems(appMenu)
		appMenu.AddSeparator()
		appMenu.AddRole(application.Hide)
		appMenu.AddRole(application.HideOthers)
		appMenu.AddSeparator()
		appMenu.AddRole(application.Quit)
	}

	file := menu.AddSubmenu("File")
	file.Add("New").SetAccelerator("CmdOrCtrl+N").OnClick(emit("new"))
	file.Add("Open…").SetAccelerator("CmdOrCtrl+O").OnClick(emit("open"))
	file.Add("Teams…").SetAccelerator("CmdOrCtrl+Shift+O").OnClick(emit("launcher"))
	file.Add("New Team…").OnClick(emit("team-creator"))
	file.Add("New Season…").OnClick(emit("new-season"))
	file.Add("New Game…").SetAccelerator("CmdOrCtrl+Shift+N").OnClick(emit("new-game"))
	file.AddSeparator()
	file.Add("Save").SetAccelerator("CmdOrCtrl+S").OnClick(emit("save"))
	file.Add("Save As…").SetAccelerator("CmdOrCtrl+Shift+S").OnClick(emit("save-as"))
	file.AddSeparator()
	file.Add("Save Team").OnClick(emit("save-team"))
	file.Add("Save Media Set").OnClick(emit("save-media"))
	file.AddSeparator()
	// Closing goes through the controller's unsaved-changes check.
	file.Add("Close").SetAccelerator("CmdOrCtrl+W").OnClick(func(*application.Context) {
		if window := app.Window.Current(); window != nil {
			window.Close()
		}
	})

	if isMac {
		// Without an Edit menu macOS drops copy and paste in text fields.
		menu.AddRole(application.EditMenu)
	}

	view := menu.AddSubmenu("View")
	view.Add("Console").SetAccelerator("CmdOrCtrl+1").OnClick(emit("view-console"))
	view.Add("Media").SetAccelerator("CmdOrCtrl+2").OnClick(emit("view-media"))
	view.Add("Roster").SetAccelerator("CmdOrCtrl+3").OnClick(emit("view-roster"))
	view.Add("Screens").SetAccelerator("CmdOrCtrl+4").OnClick(emit("view-screens"))
	view.AddSeparator()
	view.Add("Command Palette…").OnClick(emit("command-palette"))

	// Deliberately no accelerators: going live and stopping are always a
	// visible, deliberate act in the controller.
	output := menu.AddSubmenu("Output")
	output.Add("Go Live").OnClick(emit("go-live"))
	output.Add("Stop Output…").OnClick(emit("stop-output"))
	output.AddSeparator()
	output.Add("Identify Displays").OnClick(emit("identify-displays"))

	if !isMac {
		help := menu.AddSubmenu("Help")
		addUpdateItems(help)
	}
	return menu
}

// updateChecksEnabled reads the saved preference, defaulting to on.
func updateChecksEnabled(storage *Storage) bool {
	prefs, ok := storage.LoadPrefs().(map[string]any)
	if !ok {
		return true
	}
	enabled, ok := prefs["updateChecks"].(bool)
	return !ok || enabled
}
