/**
 * The Tauri host. Transitional: removed with `src-tauri` once the Wails host
 * reaches parity. It is the only module outside `controller/platform` that
 * imports Tauri.
 */

import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import type { DisplayInfo } from '../../core/monitors.js';
import type { PathStyle } from '../../core/paths.js';
import type { UpdateStatus } from '../../core/update.js';
import type { EventBus, NativeBridge } from '../native.js';

export { isTauri };

export function createTauriNative(): NativeBridge {
  return {
    pathStyle: () =>
      invoke<PathStyle>('path_style').catch((): PathStyle =>
        navigator.userAgent.includes('Windows') ? 'win32' : 'posix',
      ),
    mediaUrl: (path) => convertFileSrc(path),
    allowMedia: (paths) =>
      paths.length === 0 ? Promise.resolve() : invoke<void>('allow_media', { paths }),
    pathsExist: (paths) =>
      paths.length === 0 ? Promise.resolve([]) : invoke<boolean[]>('paths_exist', { paths }),
    readDocument: (path) => invoke<string>('read_document', { path }),
    writeDocument: (path, contents) => invoke<void>('write_document', { path, contents }),
    revealPath: (path) => invoke<void>('reveal_path', { path }),
    startupFile: () => invoke<string | null>('startup_file'),
    openDialog: async (options) => {
      const selection = await openDialog({
        multiple: options.multiple ?? false,
        directory: options.directory ?? false,
        title: options.title,
        ...(options.filters ? { filters: options.filters } : {}),
        ...(options.defaultPath ? { defaultPath: options.defaultPath } : {}),
      });
      if (selection === null) return [];
      return Array.isArray(selection) ? selection : [selection];
    },
    saveDialog: async (options) =>
      (await saveDialog({
        title: options.title,
        filters: options.filters,
        defaultPath: options.defaultPath,
      })) ?? null,
    loadPrefs: () => invoke<unknown>('load_prefs'),
    savePrefs: (value) => invoke<void>('save_prefs', { value }),
    loadRecovery: () => invoke<unknown>('load_recovery'),
    saveRecovery: (value) => invoke<void>('save_recovery', { value }),
    clearRecovery: () => invoke<void>('clear_recovery'),
    listDisplays: () => invoke<DisplayInfo[]>('list_displays'),
    identifyDisplays: () => invoke<void>('identify_displays'),
    preparePresentation: (displayId) => invoke<DisplayInfo>('prepare_presentation', { displayId }),
    showPresentation: (displayId) => invoke<DisplayInfo>('show_presentation', { displayId }),
    closePresentation: () => invoke<void>('close_presentation'),
    checkForUpdate: () => invoke<UpdateStatus>('check_for_update').catch(() => null),
    openReleasesPage: () => invoke<void>('open_releases_page'),
    quit: () => invoke<void>('quit_app'),
  };
}

/** Tauri events are app-wide here too; every Picta event name is unique. */
export function createTauriBus(): EventBus {
  return {
    emit: (name, payload) => emit(name, payload),
    listen: <T>(name: string, handler: (payload: T) => void) =>
      listen<T>(name, (event) => handler(event.payload)),
  };
}
