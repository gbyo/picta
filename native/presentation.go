package native

import (
	"errors"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Events the native side sends to the webviews. Keep in sync with
// src/app/events.ts.
const (
	EventPresentReveal    = "picta://present-reveal"
	EventPresentConceal   = "picta://present-conceal"
	EventPresentationLost = "picta://presentation-lost"
)

const presentationWindowName = "presentation"

var (
	// placementTimeout bounds how long Show waits for the window system to
	// confirm the window is fullscreen on the requested monitor.
	placementTimeout = 2 * time.Second
	placementPoll    = 40 * time.Millisecond
	// watchInterval is how often a live presentation re-checks its monitor.
	watchInterval = 250 * time.Millisecond
)

var (
	errDisplayGone    = errors.New("That display is no longer connected.")
	errNotPrepared    = errors.New("The output window was not prepared.")
	errNotPlaced      = errors.New("Picta could not place the output on the selected display, so it did not start.")
	errNoOutputWindow = errors.New("The output window could not be created.")
)

// displayPlatform is the part of display handling that differs per OS.
type displayPlatform interface {
	monitors() ([]rawMonitor, error)
	// place asks the window system to cover target with window. Called
	// before the window is first shown.
	place(window *application.WebviewWindow, target rawMonitor) error
	// monitorOf reports the monitor a shown window occupies, and whether it
	// is settled there (fullscreen where that is how placement works).
	monitorOf(window *application.WebviewWindow) (rawMonitor, bool)
}

// Presentation owns the audience window.
//
// Its rules are deliberately blunt, because putting the show on the wrong
// monitor is the worst thing Picta can do:
//
//   - The window is created hidden, and its renderer starts concealed
//     (solid black) whatever it has loaded.
//   - It is placed on the requested monitor before it is first shown.
//   - After showing, Picta waits for the window system to confirm the
//     monitor. Only then is the renderer told to reveal. Otherwise the window
//     is destroyed and Go Live fails.
//   - While live, the monitor is re-checked several times a second. If the
//     window ends up anywhere else (display unplugged, compositor moved it),
//     it is concealed and destroyed at once and the controller is told.
type Presentation struct {
	platform displayPlatform
	focus    func()

	mu     sync.Mutex
	window *application.WebviewWindow
	target rawMonitor
	watch  chan struct{}
}

// Prepare creates the hidden, concealed output window for a display.
func (p *Presentation) Prepare(displayID string) (DisplayInfo, error) {
	monitors, err := p.platform.monitors()
	if err != nil {
		return DisplayInfo{}, err
	}
	display, target, ok := findDisplay(monitors, displayID)
	if !ok {
		return DisplayInfo{}, errDisplayGone
	}

	p.Close()
	window := application.Get().Window.NewWithOptions(presentationOptions(target))
	if window == nil || window.NativeWindow() == nil {
		if window != nil {
			window.Close()
		}
		return DisplayInfo{}, errNoOutputWindow
	}
	// Wails gives every Linux window the application menu bar unless told
	// otherwise. The audience must never see it.
	window.SetMenu(nil)
	// Player intros and lineup openers have sound, and the output never gets
	// a click: WebKitGTK would otherwise refuse to start them (Linux only).
	application.InvokeSync(func() { allowAudiblePlayback(window, true) })
	if err := p.platform.place(window, target); err != nil {
		window.Close()
		return DisplayInfo{}, err
	}

	p.mu.Lock()
	p.window, p.target = window, target
	p.mu.Unlock()
	return display, nil
}

// Show reveals the prepared window, but only once it is confirmed to be on
// the requested display.
func (p *Presentation) Show(displayID string) (DisplayInfo, error) {
	monitors, err := p.platform.monitors()
	if err != nil {
		p.Close()
		return DisplayInfo{}, err
	}
	display, target, ok := findDisplay(monitors, displayID)
	if !ok {
		p.Close()
		return DisplayInfo{}, errDisplayGone
	}

	p.mu.Lock()
	window := p.window
	p.mu.Unlock()
	if window == nil {
		return DisplayInfo{}, errNotPrepared
	}
	// The topology may have changed since Prepare; re-assert placement.
	if err := p.platform.place(window, target); err != nil {
		p.Close()
		return DisplayInfo{}, err
	}
	window.Show()

	if !p.waitForPlacement(window, target) {
		p.Close()
		return DisplayInfo{}, errNotPlaced
	}
	application.Get().Event.Emit(EventPresentReveal, nil)
	// Keep keyboard focus with the operator; scoring keys must keep working.
	if p.focus != nil {
		p.focus()
	}
	p.startWatch(window, target)
	return display, nil
}

// Close tears the window down. Safe when nothing is open.
func (p *Presentation) Close() {
	p.mu.Lock()
	window := p.window
	p.window = nil
	if p.watch != nil {
		close(p.watch)
		p.watch = nil
	}
	p.mu.Unlock()
	if window != nil {
		application.Get().Event.Emit(EventPresentConceal, nil)
		window.Hide()
		window.Close()
	}
}

func (p *Presentation) waitForPlacement(window *application.WebviewWindow, target rawMonitor) bool {
	deadline := time.Now().Add(placementTimeout)
	for {
		if got, settled := p.platform.monitorOf(window); settled && sameMonitor(target, got) {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(placementPoll)
	}
}

func (p *Presentation) startWatch(window *application.WebviewWindow, target rawMonitor) {
	stop := make(chan struct{})
	p.mu.Lock()
	if p.window != window {
		p.mu.Unlock()
		return
	}
	p.watch = stop
	p.mu.Unlock()

	go func() {
		ticker := time.NewTicker(watchInterval)
		defer ticker.Stop()
		misses := 0
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
			}
			got, settled := p.platform.monitorOf(window)
			if settled && sameMonitor(target, got) {
				misses = 0
				continue
			}
			// One miss can be a compositor mid-transition; two in a row is not.
			misses++
			if misses < 2 {
				continue
			}
			p.mu.Lock()
			current := p.window == window
			p.mu.Unlock()
			if !current {
				return
			}
			p.Close()
			application.Get().Event.Emit(EventPresentationLost, nil)
			return
		}
	}()
}

func presentationOptions(target rawMonitor) application.WebviewWindowOptions {
	return application.WebviewWindowOptions{
		Name:                       presentationWindowName,
		Title:                      "Picta Output",
		URL:                        "/present.html",
		Hidden:                     true,
		Frameless:                  true,
		AlwaysOnTop:                true,
		DisableResize:              true,
		Width:                      max(target.Width, 320),
		Height:                     max(target.Height, 180),
		BackgroundColour:           application.NewRGB(0, 0, 0),
		DefaultContextMenuDisabled: true,
		DevToolsEnabled:            false,
		MinimiseButtonState:        application.ButtonHidden,
		MaximiseButtonState:        application.ButtonHidden,
		CloseButtonState:           application.ButtonHidden,
		Windows: application.WindowsWindow{
			HiddenOnTaskbar: true,
		},
		Mac: application.MacWindow{
			Backdrop: application.MacBackdropNormal,
		},
	}
}
