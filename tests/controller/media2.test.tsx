// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MediaSet } from '../../src/core/domain.js';
import { defaultMediaSet } from '../../src/core/media.js';
import { getState, setState } from '../../src/controller/state/store.js';
import { addMediaPaths } from '../../src/controller/actions/media.js';
import { readiness } from '../../src/controller/state/derive.js';
import { goLiveFromUi, sampleShow, startApp, type Started } from './harness.js';

let app: Started | null = null;
afterEach(() => {
  app?.dispose();
  app = null;
});

function media2(): MediaSet {
  const set = defaultMediaSet('Sponsors B');
  set.items = [
    { id: 'b1', type: 'image', path: '/media/bravo-one.png' },
    { id: 'b2', type: 'image', path: '/media/bravo-two.png' },
  ];
  return set;
}

describe('Media 2', () => {
  it('builds Media 2 in the Media workspace without touching Media 1', async () => {
    app = await startApp();
    act(() => setState({ mode: 'media' }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Media 2' }));
    expect(getState().mediaPool).toBe(2);
    expect(screen.getByText('Build Media 2')).toBeInTheDocument();
    const media1Before = getState().doc.show.data.media;
    await act(() => addMediaPaths(['/media/bravo-one.png', '/media/bravo-two.png']));
    const list = await screen.findByRole('list', { name: 'Media 2 rotation' });
    expect(within(list).getAllByRole('button')).toHaveLength(2);
    const data = getState().doc.show.data;
    expect(data.media2?.kind).toBe('inline');
    expect(data.media2?.data?.items.map((item) => item.path)).toEqual([
      '/media/bravo-one.png',
      '/media/bravo-two.png',
    ]);
    expect(data.media).toBe(media1Before);
    // Media 2 is stored in the show, so the show needs saving.
    expect(getState().doc.show.dirty).toBe(true);
    expect(getState().doc.media2Dirty).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Media 1' }));
    expect(screen.getByRole('list', { name: 'Media rotation' })).toBeInTheDocument();
  });

  it('plays both rotations on the Media 1 + Media 2 Layout and steps Media 2 alone', async () => {
    const show = { ...sampleShow(), media2: { kind: 'inline' as const, data: media2() } };
    app = await startApp({ show });
    act(() => setState({ armedScreenId: 'media-1-2' }));
    expect(readiness(getState()).find((item) => item.id === 'media2')).toMatchObject({
      level: 'ok',
      label: '2 Media 2 items',
    });
    await goLiveFromUi();
    const output = app.platform.output;
    const settings = output.callsTo('begin')[0]!.args[1] as {
      screen: { id: string };
      media2?: MediaSet;
    };
    expect(settings.screen.id).toBe('media-1-2');
    expect(settings.media2?.items.map((item) => item.id)).toEqual(['b1', 'b2']);
    expect(getState().output.media.itemId).toBe('m1');
    expect(getState().output.media2.itemId).toBe('b1');

    const transport = screen.getByRole('region', { name: 'Media 2 transport' });
    expect(within(transport).getByText('Bravo One')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(within(transport).getByRole('button', { name: 'Next in Media 2' }));
    expect(output.callsTo('next').at(-1)?.args).toEqual([2]);
    await waitFor(() => expect(getState().output.media2.itemId).toBe('b2'));
    expect(within(transport).getByText('Bravo Two')).toBeInTheDocument();
    expect(getState().output.media.itemId).toBe('m1');
    // The keyboard stays on Media 1.
    await user.keyboard('{ArrowRight}');
    expect(getState().output.media.itemId).toBe('m2');
    expect(getState().output.media2.itemId).toBe('b2');
  });

  it('hides the Media 2 transport on Layouts without a Media 2 panel', async () => {
    app = await startApp();
    expect(screen.queryByRole('region', { name: 'Media 2 transport' })).not.toBeInTheDocument();
    act(() => setState({ armedScreenId: 'media-1-2' }));
    expect(screen.getByRole('region', { name: 'Media 2 transport' })).toBeInTheDocument();
    expect(readiness(getState()).find((item) => item.id === 'media2')).toMatchObject({
      level: 'warn',
      label: 'No Media 2',
    });
  });
});
