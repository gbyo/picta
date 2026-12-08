/**
 * The parts of a desktop Platform that are the same for every native host:
 * everything goes through the host's `NativeBridge` and `EventBus`. Each
 * host adds only its own window control and native event wiring.
 */

import { installNative, type EventBus, type NativeBridge } from '@app/native.js';
import { OutputController } from '@app/output-controller.js';
import { MediaPreflightCache } from '@app/media-preflight.js';
import { flushPrefs, readPrefs, writePrefs } from '@app/prefs.js';
import {
  discardRecoverySnapshot,
  readRecoverySnapshot,
  writeRecoverySnapshot,
} from '@app/recovery-io.js';
import {
  chooseFolder,
  chooseMedia,
  chooseMediaSetToOpen,
  chooseMediaSetToSave,
  chooseTeamToOpen,
  chooseTeamToSave,
  openMediaSet,
  openTeam,
  saveMediaSet,
  saveTeam,
} from '@app/resource-io.js';
import {
  chooseShowToOpen,
  chooseShowToSave,
  openShowDocument,
  saveShowDocument,
} from '@app/show-io.js';
import { exportShow } from '@app/show-export-io.js';
import type { Platform } from './types.js';

export type HostParts = Pick<Platform, 'window' | 'events'> &
  Partial<Pick<Platform, 'subscribeAssetUrls'>>;

export function createNativePlatform(
  bridge: NativeBridge,
  bus: EventBus,
  host: HostParts,
): Platform {
  installNative(bridge);
  const preflight = new MediaPreflightCache();
  return {
    native: true,
    pathStyle: () => bridge.pathStyle(),
    assetUrl: (path) => bridge.mediaUrl(path),
    subscribeAssetUrls: host.subscribeAssetUrls ?? (() => () => undefined),
    createOutput: (handlers) =>
      new OutputController(handlers, bus, (path) => bridge.mediaUrl(path)),
    displays: {
      list: () => bridge.listDisplays(),
      identify: () => bridge.identifyDisplays(),
    },
    presentation: {
      prepare: (id) => bridge.preparePresentation(id),
      show: (id) => bridge.showPresentation(id),
      close: () => bridge.closePresentation(),
    },
    files: {
      allowMedia: (paths) => bridge.allowMedia(paths),
      pathsExist: (paths) => bridge.pathsExist(paths),
      reveal: (path) => bridge.revealPath(path),
      startupFile: () => bridge.startupFile(),
      openShow: openShowDocument,
      saveShow: saveShowDocument,
      openMediaSet,
      saveMediaSet,
      openTeam,
      saveTeam,
      exportShow,
    },
    dialogs: {
      chooseMedia,
      chooseFolder,
      chooseShowToOpen,
      chooseShowToSave,
      chooseTeamToOpen,
      chooseTeamToSave,
      chooseMediaSetToOpen,
      chooseMediaSetToSave,
    },
    preflight: {
      check: (items) => preflight.check(items),
      invalidate: (paths) => preflight.clear(paths),
    },
    prefs: { read: readPrefs, write: writePrefs, flush: flushPrefs },
    recovery: {
      read: readRecoverySnapshot,
      write: writeRecoverySnapshot,
      discard: discardRecoverySnapshot,
    },
    updates: {
      check: () => bridge.checkForUpdate(),
      openReleases: () => bridge.openReleasesPage(),
    },
    window: host.window,
    events: host.events,
  };
}
