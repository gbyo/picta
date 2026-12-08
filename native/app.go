// Package native is Picta's small native layer: the things that genuinely need
// the operating system. Monitor enumeration, the presentation window, narrow
// file access, local media serving, preferences, recovery and update checks.
//
// Sport rules, playback order, layouts and every other decision live in
// TypeScript, where they are easy to test. Keep it that way.
package native

import (
	"io/fs"
	"os"
	"runtime"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// Events the native side sends to the controller. Keep in sync with
// src/app/events.ts.
const (
	EventMenu           = "picta://menu"
	EventCloseRequested = "picta://close-requested"
	EventFilesDropped   = "picta://files-dropped"
)

// Config is what main passes in.
type Config struct {
	// Assets is the built frontend (dist/). Ignored by `wails3 dev`, which
	// proxies to Vite instead.
	Assets  fs.FS
	Version string
	Icon    []byte // application icon (PNG)
}

// Shell is the bound service for app-level calls.
type Shell struct {
	quitting   atomic.Bool
	controller *application.WebviewWindow
	shutdown   func()
}

// PathStyle tells the frontend's pure path logic which separator rules apply.
func (*Shell) PathStyle() string {
	if runtime.GOOS == "windows" {
		return "win32"
	}
	return "posix"
}

// StartupFile is a .picta passed on the command line, or "".
func (*Shell) StartupFile() string { return startupShow(os.Args[1:]) }

// Quit exits after the controller has resolved any unsaved-changes prompt.
func (s *Shell) Quit() {
	s.quitting.Store(true)
	s.shutdown()
	application.Get().Quit()
}

// Run builds and runs the application. It blocks until Picta exits.
func Run(config Config) error {
	storage, err := NewStorage()
	if err != nil {
		return err
	}
	media := NewMedia()
	if loopbackMedia {
		// Without it Linux cannot play video; images still load via the scheme.
		if err := media.startLoopback(); err != nil {
			println("picta: media server unavailable, video will not play:", err.Error())
		}
	}
	platform := newDisplayPlatform()
	shell := &Shell{}
	focusController := func() {
		if shell.controller != nil {
			shell.controller.Focus()
		}
	}
	presentation := &Presentation{platform: platform, focus: focusController}
	identify := &identifier{platform: platform, focus: focusController}
	displays := &Displays{platform: platform, identify: identify}
	updates := NewUpdates(config.Version)

	// Losing the controller must never leave a borderless, always-on-top
	// window on a screen. Every path out runs this.
	shell.shutdown = func() {
		presentation.Close()
		identify.closeAll()
		media.closeLoopback()
	}

	app := application.New(application.Options{
		Name:        "Picta",
		Icon:        config.Icon,
		Description: "Game-day production software for digital scorer's tables.",
		Services: []application.Service{
			application.NewService(shell),
			application.NewService(&Files{}),
			application.NewService(NewExports()),
			application.NewService(storage),
			application.NewService(media),
			application.NewService(displays),
			application.NewService(presentation),
			application.NewService(updates),
		},
		Assets: application.AssetOptions{
			Handler:    application.AssetFileServerFS(config.Assets),
			Middleware: media.middleware,
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		OnShutdown: shell.shutdown,
	})

	menu := buildMenu(app, storage)
	app.Menu.SetApplicationMenu(menu)

	controller := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             "controller",
		Title:            "Picta",
		URL:              "/",
		Width:            1280,
		Height:           720,
		MinWidth:         1024,
		MinHeight:        600,
		Hidden:           true, // revealed by the controller once it has booted
		EnableFileDrop:   true,
		BackgroundColour: application.NewRGB(17, 18, 20),
		Linux:            application.LinuxWindow{Menu: menu},
		Windows:          application.WindowsWindow{Menu: menu},
		InitialPosition:  application.WindowCentered,
	})
	shell.controller = controller

	// Closing the controller asks the frontend first (unsaved changes, live
	// output). The frontend calls Shell.Quit when it is safe.
	controller.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		if shell.quitting.Load() {
			return
		}
		event.Cancel()
		app.Event.Emit(EventCloseRequested, nil)
	})
	controller.OnWindowEvent(events.Common.WindowFilesDropped, func(event *application.WindowEvent) {
		app.Event.Emit(EventFilesDropped, event.Context().DroppedFiles())
	})

	return app.Run()
}
