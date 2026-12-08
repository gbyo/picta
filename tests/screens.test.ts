import { describe, expect, it } from 'vitest';
import {
  defaultScreens,
  resolvePanelRects,
  screenFromTemplate,
  updatePanelContent,
  validateScreens,
} from '../src/core/screens.js';

describe('flat Screen model', () => {
  it.each([
    [1920, 1080, 960],
    [3840, 1080, 1920],
  ])('resolves 50/50 exactly at %d × %d', (width, height, half) => {
    const screen = screenFromTemplate('half-left-right');
    expect(resolvePanelRects(screen, width, height)).toEqual([
      { id: 'panel-left', content: { kind: 'media' }, x: 0, y: 0, width: half, height },
      { id: 'panel-right', content: { kind: 'score' }, x: half, y: 0, width: half, height },
    ]);
  });

  it('provides exact 65/35 and 35/65 normalized geometry', () => {
    expect(screenFromTemplate('65-35-left-right').panels.map((panel) => panel.rect.width)).toEqual([
      0.65, 0.35,
    ]);
    expect(screenFromTemplate('35-65-left-right').panels.map((panel) => panel.rect.width)).toEqual([
      0.35, 0.65,
    ]);
  });

  it('provides the seven default Layouts, Media 1 + Media 2 last', () => {
    const set = defaultScreens();
    expect(set.defaultScreenId).toBe('media-score');
    expect(set.screens.map((screen) => screen.name)).toEqual([
      'Media + Score',
      'Media + Stats',
      'Full Media',
      'Full Score',
      'Full Stats',
      'Score + Ads',
      'Media 1 + Media 2',
    ]);
    const both = set.screens.at(-1)!;
    expect(both.id).toBe('media-1-2');
    expect(
      both.panels.map((panel) => [panel.content.kind, panel.rect.x, panel.rect.width]),
    ).toEqual([
      ['media', 0, 0.5],
      ['media2', 0.5, 0.5],
    ]);
    // Cues land in Media 1.
    expect(both.cueTargetPanelId).toBe(both.panels[0]!.id);
    const scoreAds = set.screens.find((screen) => screen.id === 'score-ads')!;
    expect(scoreAds.panels.map((panel) => [panel.content.kind, panel.rect.width])).toEqual([
      ['media', 0.65],
      ['score', 0.35],
    ]);
    expect(scoreAds.cueTargetPanelId).toBe(scoreAds.panels[0]!.id);
  });

  it('validates panels without a required media/program role', () => {
    const score = screenFromTemplate('full', 'Score', 'score', [{ kind: 'score' }]);
    expect(validateScreens([score], score.id).ok).toBe(true);
    const invalid = {
      ...score,
      panels: [{ ...score.panels[0]!, rect: { x: 0.8, y: 0, width: 0.4, height: 1 } }],
    };
    const checked = validateScreens([invalid], invalid.id);
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.kind).toBe('invalid-geometry');
  });

  it('accepts Media 2 panels and targets cues at Media 1 first, then Media 2', () => {
    const both = screenFromTemplate('half-left-right', 'Both', 'both', [
      { kind: 'media' },
      { kind: 'media2' },
    ]);
    const checked = validateScreens(JSON.parse(JSON.stringify([both])), both.id);
    expect(checked.ok).toBe(true);
    if (checked.ok)
      expect(checked.screens[0]!.panels.map((panel) => panel.content.kind)).toEqual([
        'media',
        'media2',
      ]);
    expect(both.cueTargetPanelId).toBe('panel-left');
    const onlyMedia2 = screenFromTemplate('half-left-right', 'B', 'b', [
      { kind: 'score' },
      { kind: 'media2' },
    ]);
    expect(onlyMedia2.cueTargetPanelId).toBe('panel-right');
    // Replacing Media 1 moves the cue target to Media 2; adding it back moves it home.
    const withoutMedia1 = updatePanelContent(both, 'panel-left', { kind: 'score' });
    expect(withoutMedia1.cueTargetPanelId).toBe('panel-right');
    expect(
      updatePanelContent(withoutMedia1, 'panel-left', { kind: 'media' }).cueTargetPanelId,
    ).toBe('panel-left');
    const blank = updatePanelContent(onlyMedia2, 'panel-right', { kind: 'blank' });
    expect(blank.cueTargetPanelId).toBeUndefined();
  });
});
