import { useEffect } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';
import { usePicta } from './state/store';
import { handleGlobalKey } from './shortcuts';
import { TopBar } from './features/shell/top-bar';
import { DialogHost } from './features/shell/dialog-host';
import { CommandPalette } from './features/shell/command-palette';
import { ShortcutsDialog } from './features/shell/shortcuts-dialog';
import { DropOverlay } from './features/shell/drop-overlay';
import { FailureBanner } from './features/shell/failure-banner';
import { ProgramDock } from './features/program/program-dock';
import { GameWorkspace } from './features/game/game-workspace';
import { MediaWorkspace } from './features/media/media-workspace';
import { RosterWorkspace } from './features/roster/roster-workspace';
import { ScreensWorkspace } from './features/screens/screens-workspace';
import { Launcher } from './features/launcher/launcher';

function Workspace() {
  const mode = usePicta((state) => state.mode);
  return (
    <main aria-label="Workspace" className="h-full min-h-0 min-w-0 bg-canvas">
      {mode === 'console' && <GameWorkspace />}
      {mode === 'media' && <MediaWorkspace />}
      {mode === 'roster' && <RosterWorkspace />}
      {mode === 'screens' && <ScreensWorkspace />}
    </main>
  );
}

export function App() {
  const theme = usePicta((state) => state.theme);
  useEffect(() => {
    document.documentElement.dataset['theme'] = theme;
  }, [theme]);
  useEffect(() => {
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, []);
  // Like native desktop buttons, a button clicked with the mouse does not keep
  // keyboard focus. Otherwise Space (next media) would re-press the last
  // stat or Point button the operator clicked. Keyboard focus is untouched.
  useEffect(() => {
    const release = (event: MouseEvent) => {
      if (event.detail === 0) return;
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      if (!target || target !== document.activeElement) return;
      if (target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'))
        return;
      if (target.hasAttribute('aria-haspopup') || target.closest('form')) return;
      target.blur();
    };
    window.addEventListener('click', release);
    return () => window.removeEventListener('click', release);
  }, []);
  // Desktop software: no browser context menu, no accidental text drags.
  useEffect(() => {
    const block = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('input, textarea')) event.preventDefault();
    };
    window.addEventListener('contextmenu', block);
    return () => window.removeEventListener('contextmenu', block);
  }, []);

  return (
    <TooltipProvider>
      <div className="flex h-full flex-col">
        <TopBar />
        <FailureBanner />
        <ProgramDock />
        <div className="min-h-0 flex-1">
          <Workspace />
        </div>
      </div>
      <Launcher />
      <DialogHost />
      <CommandPalette />
      <ShortcutsDialog />
      <DropOverlay />
      <Toaster theme={theme} />
    </TooltipProvider>
  );
}
