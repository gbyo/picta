/**
 * The Team Creator: team, roster and media steps that end in a saved show.
 * Only the name is required.
 */

import { useMemo, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Check, Film, ImageIcon, ImagePlus, Plus, X } from 'lucide-react';
import { isSupportedImagePath, isSupportedMediaPath, mediaTypeForPath } from '@core/media.js';
import { basename } from '@core/paths.js';
import { parseRosterText } from '@core/roster-import.js';
import { allSports, sportDefinition, type SportId } from '@core/sports.js';
import {
  emptyTeamCreatorDetails,
  seasonForSport,
  suggestShortName,
  TEAM_COLOR_PRESETS,
  validateTeamCreator,
  type TeamCreatorDetails,
} from '@core/team-creator.js';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { AssetImage } from '@/components/picta/asset';
import { SportIcon } from '@/components/picta/sport-icon';
import { cn } from '@/lib/utils';
import { rt } from '@/runtime';
import { getState, usePicta } from '@/state/store';
import { closeTeamCreator, createTeamFromCreator } from '@/actions/launcher';
import { notify } from '@/actions/notify';

const STEPS = [
  { id: 'team', label: 'Team' },
  { id: 'roster', label: 'Roster' },
  { id: 'media', label: 'Media' },
] as const;

const SPORTS = allSports();

function Steps({ index, onPick }: { index: number; onPick(index: number): void }) {
  return (
    <ol aria-label="Steps" className="flex items-center gap-1.5">
      {STEPS.map((step, i) => (
        <li key={step.id} className="flex items-center gap-1.5">
          {i > 0 && <span className="h-px w-6 bg-line-strong" />}
          <button
            type="button"
            onClick={() => onPick(i)}
            disabled={i > index}
            aria-current={i === index ? 'step' : undefined}
            className={cn(
              'flex items-center gap-1.5 rounded-full px-2 py-1 text-[11.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent',
              i === index ? 'bg-accent-soft text-accent' : 'text-fg-muted',
              i < index && 'hover:text-fg',
            )}
          >
            <span
              className={cn(
                'grid size-4.5 place-items-center rounded-full text-[10.5px] font-semibold',
                i < index
                  ? 'bg-ok text-black'
                  : i === index
                    ? 'bg-accent text-accent-fg'
                    : 'bg-raised text-fg-faint ring-1 ring-line-strong',
              )}
            >
              {i < index ? <Check className="size-3" /> : i + 1}
            </span>
            {step.label}
          </button>
        </li>
      ))}
    </ol>
  );
}

function TeamStep({
  details,
  update,
  error,
}: {
  details: TeamCreatorDetails;
  update(patch: Partial<TeamCreatorDetails>): void;
  error: string | null;
}) {
  const [shortEdited, setShortEdited] = useState(details.shortName !== '');
  const chooseLogo = async () => {
    const { platform } = rt();
    const picked = await platform.dialogs.chooseMedia(getState().prefs.lastDirectory);
    const path = picked.find(isSupportedImagePath);
    if (!path) {
      if (picked.length > 0) notify.warning('Choose a PNG, JPEG or WebP logo.');
      return;
    }
    await platform.files.allowMedia([path]).catch(() => undefined);
    update({ logo: path });
  };
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-[1fr_6rem_6.5rem] gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="creator-name">Team name</Label>
          <Input
            id="creator-name"
            autoFocus
            maxLength={80}
            value={details.name}
            placeholder="e.g. Ninety Six Wildcats"
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              const name = event.currentTarget.value;
              update(shortEdited ? { name } : { name, shortName: suggestShortName(name) });
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="creator-short">Short name</Label>
          <Input
            id="creator-short"
            maxLength={12}
            value={details.shortName}
            placeholder="WILD"
            onChange={(event) => {
              setShortEdited(true);
              update({ shortName: event.currentTarget.value.toLocaleUpperCase() });
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="creator-season">Season</Label>
          <Input
            id="creator-season"
            maxLength={20}
            value={details.season}
            placeholder="2026"
            onChange={(event) => update({ season: event.currentTarget.value })}
          />
        </div>
      </div>
      {error && <p className="-mt-2 text-[11.5px] text-danger">{error}</p>}

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-[12px] font-medium">Sport</legend>
        <div role="radiogroup" aria-label="Sport" className="grid grid-cols-2 gap-2">
          {SPORTS.map((sport) => {
            const checked = details.sport === sport.id;
            return (
              <button
                key={sport.id}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() =>
                  update({
                    sport: sport.id as SportId,
                    season: seasonForSport(details.season, details.sport, sport.id as SportId),
                  })
                }
                className={cn(
                  'flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent',
                  checked
                    ? 'border-accent bg-accent-soft'
                    : 'border-line-strong bg-raised hover:bg-raised-hover',
                )}
              >
                <span
                  className={cn(
                    'grid size-9 place-items-center rounded-full',
                    checked ? 'bg-accent text-accent-fg' : 'bg-sunken text-fg-muted',
                  )}
                >
                  <SportIcon sport={sport.id as SportId} className="size-5" />
                </span>
                <span className="text-[13px] font-medium">{sport.name}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-[12px] font-medium">Colours</legend>
        <div className="flex flex-wrap items-center gap-1.5">
          {TEAM_COLOR_PRESETS.map((preset) => {
            const active =
              preset.primary === details.primary && preset.secondary === details.secondary;
            return (
              <button
                key={preset.name}
                type="button"
                aria-label={`${preset.name} colours`}
                aria-pressed={active}
                title={preset.name}
                onClick={() => update({ primary: preset.primary, secondary: preset.secondary })}
                className={cn(
                  'relative size-7 overflow-hidden rounded-full outline-none ring-1 ring-line-strong focus-visible:ring-2 focus-visible:ring-accent',
                  active && 'ring-2 ring-accent ring-offset-2 ring-offset-overlay',
                )}
                style={{
                  background: `linear-gradient(135deg, ${preset.primary} 0 60%, ${preset.secondary} 60% 100%)`,
                }}
              />
            );
          })}
          <span className="mx-1 h-5 w-px bg-line-strong" />
          {(['primary', 'secondary'] as const).map((which) => (
            <input
              key={which}
              type="color"
              aria-label={which === 'primary' ? 'Primary colour' : 'Secondary colour'}
              value={details[which]}
              onChange={(event) => update({ [which]: event.currentTarget.value })}
              className="h-7 w-9 cursor-pointer rounded-[4px] border border-line-strong bg-transparent p-0.5"
            />
          ))}
        </div>
      </fieldset>

      <div className="grid gap-1.5">
        <span className="text-[12px] font-medium">Logo (optional)</span>
        <div className="flex items-center gap-2">
          {details.logo ? (
            <>
              <AssetImage
                path={details.logo}
                className="size-9 rounded-md bg-white object-contain p-0.5 ring-1 ring-line-strong"
              />
              <span className="min-w-0 flex-1 truncate text-[12px] text-fg-muted">
                {basename(details.logo, getState().pathStyle)}
              </span>
              <Button size="sm" onClick={() => void chooseLogo()}>
                Change…
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Remove logo"
                onClick={() => update({ logo: null })}
              >
                <X />
              </Button>
            </>
          ) : (
            <Button onClick={() => void chooseLogo()}>
              <ImagePlus />
              Choose Logo…
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function RosterStep({
  details,
  update,
}: {
  details: TeamCreatorDetails;
  update(patch: Partial<TeamCreatorDetails>): void;
}) {
  const parsed = useMemo(
    () => parseRosterText(details.roster, sportDefinition(details.sport).positions),
    [details.roster, details.sport],
  );
  return (
    <div className="grid gap-2">
      <p className="text-[12px] text-fg-muted">One player per line: number, name, position.</p>
      <div className="grid grid-cols-2 gap-3">
        <Textarea
          autoFocus
          value={details.roster}
          onChange={(event) => update({ roster: event.currentTarget.value })}
          placeholder={
            details.sport === 'basketball'
              ? '3 Jordan Ellis G\n11, Sofia Ramirez, Forward\n24\tHannah Brooks\tC'
              : '7 Avery Chen OH\n12, Hannah Brooks, Outside Hitter\n2\tMaya Okafor\tS'
          }
          aria-label="Roster text"
          className="h-60 resize-none font-mono text-[12px]"
        />
        <ScrollArea className="h-60 rounded-md border border-line bg-sunken/40">
          {parsed.players.length === 0 ? (
            <p className="p-4 text-center text-[12px] text-fg-faint">No players</p>
          ) : (
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-surface text-[11px] tracking-[0.06em] text-fg-faint uppercase">
                <tr>
                  <th className="w-12 px-2 py-1.5 text-right font-semibold">#</th>
                  <th className="px-2 py-1.5 text-left font-semibold">Name</th>
                  <th className="px-2 py-1.5 text-left font-semibold">Pos.</th>
                </tr>
              </thead>
              <tbody>
                {parsed.players.map((player, index) => (
                  <tr key={index} className="border-t border-line">
                    <td className="px-2 py-1 text-right font-mono tabular-nums">
                      {player.number || '–'}
                    </td>
                    <td className="truncate px-2 py-1">{player.name}</td>
                    <td className="px-2 py-1 text-fg-muted">{player.position}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </ScrollArea>
      </div>
      <p className="text-[11.5px] text-fg-faint">
        {parsed.players.length} player{parsed.players.length === 1 ? '' : 's'}
        {parsed.skipped.length > 0 ? ` · ${parsed.skipped.length} line(s) skipped` : ''}
      </p>
    </div>
  );
}

function MediaStep({
  details,
  update,
}: {
  details: TeamCreatorDetails;
  update(patch: Partial<TeamCreatorDetails>): void;
}) {
  const style = usePicta((state) => state.pathStyle);
  const [pool, setPool] = useState<1 | 2>(1);
  const key = pool === 1 ? 'media' : 'media2';
  const items = details[key];
  const add = async () => {
    const { platform } = rt();
    const picked = await platform.dialogs.chooseMedia(getState().prefs.lastDirectory);
    const usable = picked.filter(isSupportedMediaPath);
    if (picked.length > usable.length)
      notify.warning('Picta plays PNG, JPEG, WebP, MP4 and WebM files.');
    if (usable.length === 0) return;
    await platform.files.allowMedia(usable).catch(() => undefined);
    update({ [key]: [...items, ...usable.filter((path) => !items.includes(path))] });
  };
  const move = (index: number, delta: number) => {
    const next = items.slice();
    const [item] = next.splice(index, 1);
    next.splice(Math.max(0, Math.min(next.length, index + delta)), 0, item!);
    update({ [key]: next });
  };
  return (
    <div className="grid gap-3">
      <div
        role="radiogroup"
        aria-label="Rotation"
        className="flex w-fit items-center gap-0.5 rounded-md border border-line bg-surface p-0.5"
      >
        {([1, 2] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={pool === value}
            onClick={() => setPool(value)}
            className={cn(
              'h-6 rounded-[5px] px-2.5 text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent',
              pool === value ? 'bg-raised text-fg' : 'text-fg-muted hover:text-fg',
            )}
          >
            Media {value}
            <span className="ml-1.5 text-[11px] text-fg-faint tabular-nums">
              {details[value === 1 ? 'media' : 'media2'].length}
            </span>
          </button>
        ))}
      </div>
      <ScrollArea className="h-52 rounded-md border border-line bg-sunken/40">
        {items.length === 0 ? (
          <div className="flex h-52 flex-col items-center justify-center gap-2 text-center">
            <p className="text-[12px] text-fg-faint">No media</p>
            <Button onClick={() => void add()}>
              <Plus />
              Add Images & Videos…
            </Button>
          </div>
        ) : (
          <ul aria-label={`Media ${pool}`} className="divide-y divide-line">
            {items.map((path, index) => (
              <li key={path} className="flex items-center gap-2 px-2 py-1.5">
                <span className="w-5 text-right font-mono text-[11px] text-fg-faint tabular-nums">
                  {index + 1}
                </span>
                {mediaTypeForPath(path) === 'video' ? (
                  <Film className="size-4 text-fg-faint" />
                ) : (
                  <ImageIcon className="size-4 text-fg-faint" />
                )}
                <span className="min-w-0 flex-1 truncate text-[12px]">{basename(path, style)}</span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Move ${basename(path, style)} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Move ${basename(path, style)} down`}
                  disabled={index === items.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${basename(path, style)}`}
                  onClick={() => update({ [key]: items.filter((item) => item !== path) })}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
      <div className="flex items-center gap-3">
        {items.length > 0 && (
          <Button onClick={() => void add()}>
            <Plus />
            Add More…
          </Button>
        )}
        <label className="ml-auto flex items-center gap-2 text-[12px] text-fg-muted">
          Show each image for
          <Input
            type="number"
            min={1}
            max={600}
            aria-label="Seconds per image"
            value={details.imageSeconds}
            onChange={(event) => update({ imageSeconds: Number(event.currentTarget.value) || 10 })}
            className="h-7 w-16 text-right"
          />
          seconds
        </label>
      </div>
    </div>
  );
}

export function TeamCreator() {
  const [details, setDetails] = useState<TeamCreatorDetails>(() => emptyTeamCreatorDetails());
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const update = (patch: Partial<TeamCreatorDetails>) => {
    setDetails((current) => ({ ...current, ...patch }));
    setError(null);
  };
  const last = step === STEPS.length - 1;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateTeamCreator(details);
    if (errors.name || errors.logo) {
      setStep(0);
      setError(errors.name ?? errors.logo ?? null);
      return;
    }
    if (!last) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    try {
      await createTeamFromCreator(details);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && closeTeamCreator()}>
      <DialogContent
        className="w-[min(640px,calc(100%-32px))] gap-0 p-0 sm:max-w-none"
        showCloseButton={false}
      >
        <form onSubmit={(event) => void submit(event)} className="grid">
          <div className="grid min-w-0 gap-4 p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <DialogTitle className="text-[15px] font-semibold">New Team</DialogTitle>
              </div>
              <Steps index={step} onPick={(index) => index < step && setStep(index)} />
            </div>
            <div className="min-h-[20rem]">
              {step === 0 && <TeamStep details={details} update={update} error={error} />}
              {step === 1 && <RosterStep details={details} update={update} />}
              {step === 2 && <MediaStep details={details} update={update} />}
            </div>
            <div className="flex items-center gap-2 border-t border-line pt-4">
              <Button onClick={() => closeTeamCreator()} disabled={busy}>
                Cancel
              </Button>
              <div className="ml-auto flex gap-2">
                {step > 0 && (
                  <Button onClick={() => setStep(step - 1)} disabled={busy}>
                    Back
                  </Button>
                )}
                <Button variant="primary" type="submit" disabled={busy}>
                  {last ? 'Create' : 'Next'}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
