/**
 * Native document behaviour: New, Open, Save, Save As, linked `.pictaset` and
 * `.pictateam` resources, unsaved-change prompts, crash recovery and quit.
 *
 * Opening anything is "latest wins": a slow open that is overtaken by a newer
 * request can never commit. Nothing is replaced until the replacement has been
 * read, parsed and validated.
 */

import { teamReadOnlyReason } from '@core/team-file.js';
import { emptyGameLog } from '@core/game-log.js';
import type { MediaSet, ShowDocument, Team } from '@core/domain.js';
import { defaultMediaSet } from '@core/media.js';
import { basename, dirname } from '@core/paths.js';
import { createScoreHistory, defaultScore } from '@core/score.js';
import { defaultShowDocument } from '@core/show-file.js';
import { emptyStatLog } from '@core/stat-log.js';
import { createTeam } from '@core/teams.js';
import { showFileNameFor } from '@core/team-creator.js';
import {
  inlineMediaSession,
  OperationGeneration,
  replaceMediaInSession,
  replaceTeamInSession,
  runLatestOpen,
  sessionFromShow,
  type DocumentSession,
} from '@app/document-lifecycle.js';
import { hasUnsavedWork, type RecoverySnapshot } from '@app/recovery.js';
import { runSaveTransaction } from '@app/save-transaction.js';
import { teamMediaRefs } from '@core/teams.js';
import { rt } from '../runtime.js';
import { ask, type NewTeamDetails } from '../state/dialogs.js';
import {
  anyDirty,
  defaultLiveGroup,
  dirtyNames,
  opponentScoreSide,
  poolSetOf,
  scoreOf,
  teamOf,
} from '../state/derive.js';
import { getState, setState, type DocumentState, type MediaPool } from '../state/store.js';
import { invalidatePreflight, stopOutput } from './output.js';
import { notify } from './notify.js';
import { clearRecovery } from './sync.js';
import { rememberShow } from './library.js';

const openOperations = new OperationGeneration();

function rememberDirectory(path: string): void {
  const state = getState();
  const prefs = { ...state.prefs, lastDirectory: dirname(path, state.pathStyle) };
  rt().platform.prefs.write(prefs);
  setState({ prefs });
}

/** Replace the whole document and reset everything that belonged to the old one. */
function adopt(doc: DocumentState): void {
  const data = doc.show.data;
  const team = teamOf(data);
  setState({
    doc,
    scoreHistory: createScoreHistory(scoreOf(data)),
    statLog: emptyStatLog(),
    gameLog: emptyGameLog(),
    armedScreenId: data.defaultScreenId,
    manual: null,
    selectedMediaIds: [],
    selectedPlayerId: null,
    selectedGroupId: team?.groups[0]?.id ?? null,
    editingScreenId: null,
    selectedPanelId: null,
    statsGroupId: null,
  });
  invalidatePreflight();
  // Let the controller's previews and the output render this document's
  // media. Opening a show grants this too; recovery and New must as well.
  const paths = [
    ...(data.media.data?.items ?? []).filter((item) => !item.missing).map((item) => item.path),
    ...(data.media2?.data?.items ?? []).filter((item) => !item.missing).map((item) => item.path),
    ...(team ? teamMediaRefs(team) : []).filter((ref) => !ref.missing).map((ref) => ref.path),
  ];
  if (paths.length > 0)
    void rt()
      .platform.files.allowMedia(paths)
      .catch(() => undefined);
}

function toSession(doc: DocumentState): DocumentSession {
  return doc;
}

async function showError(title: string, message: string): Promise<void> {
  notify.error(title, message);
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export async function saveShow(asNew = false): Promise<boolean> {
  const { platform } = rt();
  const state = getState();
  const style = state.pathStyle;
  const doc = state.doc;
  const data = doc.show.data;
  const team = teamOf(data);
  const suggested = doc.show.filePath
    ? basename(doc.show.filePath, style)
    : team
      ? showFileNameFor(team.name, team.season)
      : 'Untitled.picta';
  const outcome = await runSaveTransaction(
    doc.show.filePath,
    asNew,
    () => platform.dialogs.chooseShowToSave(state.prefs.lastDirectory, suggested),
    (path) => platform.files.saveShow(path, data, style),
  );
  if (outcome.status === 'cancelled') return false;
  if (outcome.status === 'failed') {
    await showError(
      'The show could not be saved',
      'message' in outcome.result ? outcome.result.message : '',
    );
    return false;
  }
  setState((s) => ({
    doc: {
      ...s.doc,
      // Edits made while the write was in flight keep the show dirty.
      show: { ...s.doc.show, filePath: outcome.path, dirty: s.doc.show.data !== data },
      // Inline resources were written as part of the show.
      mediaDirty:
        s.doc.show.data.media.kind === 'inline' && s.doc.show.data === data
          ? false
          : s.doc.mediaDirty,
      media2Dirty:
        s.doc.show.data.media2?.kind !== 'file' && s.doc.show.data === data
          ? false
          : s.doc.media2Dirty,
      teamDirty:
        s.doc.show.data.team?.kind !== 'file' && s.doc.show.data === data ? false : s.doc.teamDirty,
    },
  }));
  rememberDirectory(outcome.path);
  rememberShow(outcome.path, data);
  notify.info(`Saved ${basename(outcome.path, style)}`);
  return true;
}

/**
 * Save one pool's rotation as a `.pictaset` and link the pool to it. Media 1
 * and Media 2 each have their own linked file (or none).
 */
export async function saveMedia(asNew = false, pool: MediaPool = 1): Promise<boolean> {
  const { platform } = rt();
  const state = getState();
  const style = state.pathStyle;
  const data = poolSetOf(state.doc.show.data, pool, style);
  const currentPath = pool === 2 ? state.doc.media2FilePath : state.doc.mediaFilePath;
  const outcome = await runSaveTransaction(
    currentPath,
    asNew,
    () =>
      platform.dialogs.chooseMediaSetToSave(
        state.prefs.lastDirectory,
        `${data.name.replace(/[^\w.-]+/g, '-') || 'Media'}.pictaset`,
      ),
    (path) => platform.files.saveMediaSet(path, data, style),
  );
  if (outcome.status === 'cancelled') return false;
  if (outcome.status === 'failed') {
    await showError(
      'The media set could not be saved',
      'message' in outcome.result ? outcome.result.message : '',
    );
    return false;
  }
  setState((s) => {
    const resource = pool === 2 ? s.doc.show.data.media2 : s.doc.show.data.media;
    const wasLinked = resource?.kind === 'file' && resource.path === outcome.path;
    // Edits made while the dialog or write was in progress stay, and stay unsaved.
    const latest = poolSetOf(s.doc.show.data, pool, style);
    const linked = { kind: 'file' as const, path: outcome.path, data: latest };
    return {
      doc: {
        ...s.doc,
        ...(pool === 2
          ? { media2FilePath: outcome.path, media2Dirty: latest !== data }
          : { mediaFilePath: outcome.path, mediaDirty: latest !== data }),
        show: {
          ...s.doc.show,
          data:
            pool === 2
              ? { ...s.doc.show.data, media2: linked }
              : { ...s.doc.show.data, media: linked },
          dirty: s.doc.show.dirty || !wasLinked,
        },
      },
    };
  });
  rememberDirectory(outcome.path);
  notify.info(`Saved ${basename(outcome.path, style)}`);
  return true;
}

export async function saveTeam(asNew = false): Promise<boolean> {
  const { platform } = rt();
  const state = getState();
  const style = state.pathStyle;
  const team = teamOf(state.doc.show.data);
  if (!team) return true;
  const outcome = await runSaveTransaction(
    state.doc.teamFilePath,
    asNew,
    () =>
      platform.dialogs.chooseTeamToSave(
        state.prefs.lastDirectory,
        `${team.name.replace(/[^\w.-]+/g, '-') || 'Team'}.pictateam`,
      ),
    (path) => platform.files.saveTeam(path, team, style),
  );
  if (outcome.status === 'cancelled') return false;
  if (outcome.status === 'failed') {
    await showError(
      'The team could not be saved',
      'message' in outcome.result ? outcome.result.message : '',
    );
    return false;
  }
  setState((s) => {
    const wasLinked =
      s.doc.show.data.team?.kind === 'file' && s.doc.show.data.team.path === outcome.path;
    const latest = teamOf(s.doc.show.data) ?? team;
    return {
      doc: {
        ...s.doc,
        teamFilePath: outcome.path,
        teamDirty: latest !== team,
        show: {
          ...s.doc.show,
          data: { ...s.doc.show.data, team: { kind: 'file', path: outcome.path, data: latest } },
          dirty: s.doc.show.dirty || !wasLinked,
        },
      },
    };
  });
  rememberDirectory(outcome.path);
  notify.info(`Saved ${basename(outcome.path, style)}`);
  return true;
}

/** Offer to save everything unsaved. Resolves false when the operator cancels. */
export async function ensureSaved(reason: string): Promise<boolean> {
  const state = getState();
  if (!anyDirty(state.doc)) return true;
  const choice = await ask.saveChanges(dirtyNames(state.doc, state.pathStyle), reason);
  if (choice === 'cancel') return false;
  if (choice === 'discard') return true;
  if (getState().doc.mediaDirty && getState().doc.mediaFilePath && !(await saveMedia()))
    return false;
  if (getState().doc.media2Dirty && getState().doc.media2FilePath && !(await saveMedia(false, 2)))
    return false;
  if (getState().doc.teamDirty && getState().doc.teamFilePath && !(await saveTeam())) return false;
  const doc = getState().doc;
  const showNeedsSave =
    doc.show.dirty ||
    (doc.mediaDirty && !doc.mediaFilePath) ||
    (doc.media2Dirty && !doc.media2FilePath) ||
    (doc.teamDirty && !doc.teamFilePath);
  if (showNeedsSave && !(await saveShow())) return false;
  return true;
}

/** Replacing a linked resource offers to save that resource first. */
async function ensureResourceSaved(kind: 'media' | 'media2' | 'team'): Promise<boolean> {
  const state = getState();
  const dirty =
    kind === 'media'
      ? state.doc.mediaDirty
      : kind === 'media2'
        ? state.doc.media2Dirty
        : state.doc.teamDirty;
  if (!dirty) return true;
  const path =
    kind === 'media'
      ? state.doc.mediaFilePath
      : kind === 'media2'
        ? state.doc.media2FilePath
        : state.doc.teamFilePath;
  const choice = await ask.saveChanges(
    [
      path
        ? basename(path, state.pathStyle)
        : kind === 'media'
          ? 'Media (in show)'
          : kind === 'media2'
            ? 'Media 2 (in show)'
            : 'Team (in show)',
    ],
    kind === 'team' ? 'replacing the team' : 'replacing the media set',
  );
  if (choice === 'cancel') return false;
  if (choice === 'discard') return true;
  return kind === 'media' ? saveMedia() : kind === 'media2' ? saveMedia(false, 2) : saveTeam();
}

// ---------------------------------------------------------------------------
// Shows
// ---------------------------------------------------------------------------

export async function newShow(): Promise<void> {
  const operation = openOperations.start();
  if (!(await ensureSaved('starting a new show'))) return;
  if (!openOperations.isCurrent(operation)) return;
  await stopOutput();
  adopt({
    show: { filePath: null, data: defaultShowDocument(), dirty: false },
    mediaFilePath: null,
    mediaDirty: false,
    media2FilePath: null,
    media2Dirty: false,
    teamFilePath: null,
    teamDirty: false,
  });
  notify.info('New show');
}

/**
 * Replace the document with a show built in memory (the Team Creator), after
 * offering to save the current one. Resolves false when the operator cancels.
 */
export async function adoptNewShow(data: ShowDocument): Promise<boolean> {
  const operation = openOperations.start();
  if (!(await ensureSaved('creating a new team'))) return false;
  if (!openOperations.isCurrent(operation)) return false;
  await stopOutput();
  adopt({
    show: { filePath: null, data, dirty: true },
    mediaFilePath: null,
    mediaDirty: false,
    media2FilePath: null,
    media2Dirty: false,
    teamFilePath: null,
    teamDirty: false,
  });
  const team = data.team?.data;
  setState({ statsGroupId: team ? (defaultLiveGroup(team)?.id ?? null) : null });
  return true;
}

export async function openShow(path?: string): Promise<void> {
  const { platform } = rt();
  const outcome = await runLatestOpen(
    openOperations,
    async () => {
      if (!(await ensureSaved('opening another show'))) return null;
      const target =
        path ?? (await platform.dialogs.chooseShowToOpen(getState().prefs.lastDirectory));
      if (!target) return null;
      return platform.files.openShow(target, getState().pathStyle);
    },
    (result) => result.ok,
    (result) => {
      if (!result.ok) return;
      // The current show and output stay untouched until the replacement has
      // been parsed, hydrated and validated.
      void stopOutput();
      adopt(sessionFromShow(result));
    },
  );
  if (outcome.status === 'failed' && !outcome.value.ok) {
    await showError('That show could not be opened', outcome.value.message);
    return;
  }
  if (outcome.status === 'error') {
    await showError('That show could not be opened', String(outcome.error));
    return;
  }
  if (outcome.status !== 'committed' || !outcome.value.ok) return;
  const result = outcome.value;
  const style = getState().pathStyle;
  rememberDirectory(result.filePath);
  rememberShow(result.filePath, result.data, { opened: true });
  notify.info(`Opened ${basename(result.filePath, style)}`);
  if (result.migratedFromV1)
    notify.warning('This show was made by an older Picta. It will be upgraded when you save it.');
  warnIfReadOnly(result.data.team?.data);
  if (result.missingResources.length > 0)
    notify.warning(
      `Could not load ${result.missingResources.map((item) => basename(item.path, style)).join(' and ')}. Re-open it from ${result.missingResources.some((item) => item.kind === 'team') ? 'the Team tab' : 'the Media tab'}.`,
    );
  else if (result.missingCount > 0)
    notify.warning(
      `${result.missingCount} media file${result.missingCount === 1 ? '' : 's'} could not be found.`,
    );
}

// ---------------------------------------------------------------------------
// Media sets
// ---------------------------------------------------------------------------

const poolResource = (pool: MediaPool) => (pool === 2 ? 'media2' : 'media');

/** Start an empty rotation stored in the show, for Media 1 or Media 2. */
export async function newMediaSet(pool: MediaPool = 1): Promise<void> {
  const operation = openOperations.start();
  if (getState().output.phase !== 'off') return;
  if (!(await ensureResourceSaved(poolResource(pool)))) return;
  if (!openOperations.isCurrent(operation)) return;
  setState((s) => ({
    doc: inlineMediaSession(s.doc, defaultMediaSet(pool === 2 ? 'Media 2' : 'Media'), pool),
    ...(s.mediaPool === pool ? { selectedMediaIds: [] } : {}),
  }));
  invalidatePreflight();
}

/** Link Media 1 or Media 2 to a `.pictaset`. */
export async function openMediaSet(path?: string, pool: MediaPool = 1): Promise<void> {
  const { platform } = rt();
  if (getState().output.phase !== 'off') {
    notify.warning('Stop output before replacing the media rotation.');
    return;
  }
  const outcome = await runLatestOpen(
    openOperations,
    async () => {
      if (!(await ensureResourceSaved(poolResource(pool)))) return null;
      const target =
        path ?? (await platform.dialogs.chooseMediaSetToOpen(getState().prefs.lastDirectory));
      if (!target) return null;
      return platform.files.openMediaSet(target, getState().pathStyle);
    },
    (result) => result.ok,
    (result) => {
      if (!result.ok || getState().output.phase !== 'off') return;
      const next = replaceMediaInSession(getState().doc, result, pool);
      setState({ doc: { ...next, show: { ...next.show, dirty: true } }, selectedMediaIds: [] });
      invalidatePreflight();
    },
  );
  if (outcome.status === 'failed' && !outcome.value.ok) {
    await showError('That media set could not be opened', outcome.value.message);
    return;
  }
  if (outcome.status === 'error') {
    await showError('That media set could not be opened', String(outcome.error));
    return;
  }
  if (outcome.status !== 'committed' || !outcome.value.ok) return;
  rememberDirectory(outcome.value.filePath);
  if (outcome.value.missingPaths.length > 0)
    notify.warning(
      `${outcome.value.missingPaths.length} media file${outcome.value.missingPaths.length === 1 ? '' : 's'} could not be found.`,
    );
}

/** Stop using a linked `.pictaset` and keep its items inside the show instead. */
export function embedMediaSet(pool: MediaPool = 1): void {
  const state = getState();
  const resource = pool === 2 ? state.doc.show.data.media2 : state.doc.show.data.media;
  if (resource?.kind !== 'file') return;
  const data: MediaSet = poolSetOf(state.doc.show.data, pool, state.pathStyle);
  setState((s) => ({ doc: inlineMediaSession(s.doc, data, pool) }));
  notify.info(
    pool === 2
      ? 'Media 2 is now stored in the show.'
      : 'The media rotation is now stored in the show.',
  );
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

function warnIfReadOnly(team: Team | undefined): void {
  const reason = team ? teamReadOnlyReason(team) : null;
  if (reason) notify.warning(reason);
}

export function teamFromDetails(details: NewTeamDetails): Team {
  return createTeam(details.name, details.sport, details.primary, details.secondary);
}

export async function createNewTeam(): Promise<void> {
  const operation = openOperations.start();
  if (!(await ensureResourceSaved('team'))) return;
  const details = await ask.newTeam();
  if (!details || !openOperations.isCurrent(operation)) return;
  const team = teamFromDetails(details);
  setState((s) => {
    const data: ShowDocument = {
      ...s.doc.show.data,
      team: { kind: 'inline', data: team },
      event: {
        stats: {},
        liveGroups: {},
        score: defaultScore(
          team.sport,
          team,
          s.doc.show.data.teamSide,
          opponentScoreSide(s.doc.show.data),
        ),
      },
    };
    return {
      doc: {
        ...s.doc,
        show: { ...s.doc.show, data, dirty: true },
        teamFilePath: null,
        teamDirty: true,
      },
      scoreHistory: createScoreHistory(data.event.score!),
      statLog: emptyStatLog(),
      gameLog: emptyGameLog(),
      selectedPlayerId: null,
      selectedGroupId: team.groups[0]?.id ?? null,
      statsGroupId: defaultLiveGroup(team)?.id ?? null,
      mode: 'roster',
    };
  });
  notify.info(`Created ${team.name}`);
}

export async function openTeam(path?: string): Promise<void> {
  const { platform } = rt();
  const outcome = await runLatestOpen(
    openOperations,
    async () => {
      if (!(await ensureResourceSaved('team'))) return null;
      const target =
        path ?? (await platform.dialogs.chooseTeamToOpen(getState().prefs.lastDirectory));
      if (!target) return null;
      return platform.files.openTeam(target, getState().pathStyle);
    },
    (result) => result.ok,
    (result) => {
      if (!result.ok) return;
      const next = replaceTeamInSession(toSession(getState().doc), result);
      setState({
        doc: { ...next, show: { ...next.show, dirty: true } },
        scoreHistory: createScoreHistory(next.show.data.event.score!),
        statLog: emptyStatLog(),
        gameLog: emptyGameLog(),
        selectedPlayerId: null,
        selectedGroupId: result.data.groups[0]?.id ?? null,
        statsGroupId: null,
        manual: null,
      });
      warnIfReadOnly(result.data);
    },
  );
  if (outcome.status === 'failed' && !outcome.value.ok) {
    await showError('That team could not be opened', outcome.value.message);
    return;
  }
  if (outcome.status === 'error') {
    await showError('That team could not be opened', String(outcome.error));
    return;
  }
  if (outcome.status !== 'committed' || !outcome.value.ok) return;
  rememberDirectory(outcome.value.filePath);
  notify.info(`Opened ${outcome.value.data.name}`);
  if (outcome.value.missingPaths.length > 0)
    notify.warning(
      `${outcome.value.missingPaths.length} team media file${outcome.value.missingPaths.length === 1 ? '' : 's'} could not be found.`,
    );
}

export async function reveal(kind: 'show' | 'media' | 'media2' | 'team'): Promise<void> {
  const doc = getState().doc;
  const path =
    kind === 'show'
      ? doc.show.filePath
      : kind === 'media'
        ? doc.mediaFilePath
        : kind === 'media2'
          ? doc.media2FilePath
          : doc.teamFilePath;
  if (!path) {
    notify.info('Save it first to reveal it on disk.');
    return;
  }
  try {
    await rt().platform.files.reveal(path);
  } catch (error) {
    notify.error('Could not reveal the file', String(error));
  }
}

export async function revealPath(path: string): Promise<void> {
  try {
    await rt().platform.files.reveal(path);
  } catch (error) {
    notify.error('Could not reveal the file', String(error));
  }
}

// ---------------------------------------------------------------------------
// Recovery and lifecycle
// ---------------------------------------------------------------------------

export function applyRecovery(snapshot: RecoverySnapshot): void {
  adopt({
    show: { filePath: snapshot.showFilePath, data: snapshot.data, dirty: snapshot.showDirty },
    mediaFilePath: snapshot.mediaFilePath,
    mediaDirty: snapshot.mediaDirty,
    media2FilePath: snapshot.media2FilePath ?? null,
    media2Dirty: snapshot.media2Dirty ?? false,
    teamFilePath: snapshot.teamFilePath,
    teamDirty: snapshot.teamDirty,
  });
}

export async function offerRecovery(): Promise<boolean> {
  const { platform } = rt();
  const snapshot = await platform.recovery.read();
  if (!snapshot || !hasUnsavedWork(snapshot)) return false;
  const style = getState().pathStyle;
  const names = dirtyNames(
    {
      show: { filePath: snapshot.showFilePath, data: snapshot.data, dirty: snapshot.showDirty },
      mediaFilePath: snapshot.mediaFilePath,
      mediaDirty: snapshot.mediaDirty,
      media2FilePath: snapshot.media2FilePath ?? null,
      media2Dirty: snapshot.media2Dirty ?? false,
      teamFilePath: snapshot.teamFilePath,
      teamDirty: snapshot.teamDirty,
    },
    style,
  );
  const choice = await ask.recovery(snapshot.savedAt, names);
  if (choice === 'recover') {
    applyRecovery(snapshot);
    notify.success('Recovered unsaved work from your last session.');
    return true;
  }
  await platform.recovery.discard();
  return false;
}

export async function requestQuit(): Promise<void> {
  const { platform } = rt();
  if (!(await ensureSaved('quitting Picta'))) return;
  await stopOutput();
  await clearRecovery();
  const geometry = await platform.window.geometry();
  const prefs = geometry ? { ...getState().prefs, window: geometry } : getState().prefs;
  await platform.prefs.flush(prefs);
  await platform.presentation.close().catch(() => undefined);
  await platform.window.quit().catch(() => undefined);
}
