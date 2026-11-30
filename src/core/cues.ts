/** Testable cue sequencing.  Presentation never owns this state machine. */

import type { Cue } from './domain.js';

export interface CueRunner {
  /**
   * Return true only after the cue actually rendered/played. With `hold`, a
   * cue that played stays on screen and resolves only when cancelled.
   */
  run(cue: Cue, index: number, total: number, hold: boolean): Promise<boolean>;
  cancel?(): void;
  /** Hold was switched off while a cue was being held: let it finish now. */
  release?(): void;
}

export interface CueQueueState {
  active: boolean;
  index: number;
  total: number;
  current: Cue | null;
}

/** What one cue in a sequence actually did. */
export type CueOutcome = 'played' | 'failed' | 'cancelled';

export interface CueQueueHandlers {
  onState?(state: CueQueueState): void;
  onSkipped?(cue: Cue, index: number, reason: 'failed' | 'cancelled'): void;
  /** A video could not play and its fallback card was shown instead. */
  onFallback?(cue: Cue, index: number): void;
  onFinished?(): void;
}

/**
 * Small serial queue for player/media/group cues.
 *
 * A generation number makes late promises from a cancelled video harmless. A
 * failed cue is skipped, while a user cancellation ends the whole sequence.
 */
export class CueQueue {
  #runner: CueRunner;
  #handlers: CueQueueHandlers;
  #items: Cue[] = [];
  #index = -1;
  #active = false;
  #generation = 0;
  #runPromise: Promise<void> | null = null;
  #outcomes: CueOutcome[] = [];
  #hold = false;

  constructor(runner: CueRunner, handlers: CueQueueHandlers = {}) {
    this.#runner = runner;
    this.#handlers = handlers;
  }

  get state(): CueQueueState {
    return {
      active: this.#active,
      index: this.#index,
      total: this.#items.length,
      current: this.#index >= 0 ? (this.#items[this.#index] ?? null) : null,
    };
  }

  get active(): boolean {
    return this.#active;
  }

  /**
   * With hold on, the queue never moves on by itself: each cue stays on
   * screen until next(), previous() or cancel(). Turning it off releases a
   * held cue so the sequence continues.
   */
  setHold(hold: boolean): void {
    if (this.#hold === hold) return;
    this.#hold = hold;
    if (!hold && this.#active) this.#runner.release?.();
  }

  get hold(): boolean {
    return this.#hold;
  }

  /** Resolves with one outcome per cue that was reached. */
  async play(cues: readonly Cue[], options: { hold?: boolean } = {}): Promise<CueOutcome[]> {
    this.cancel(false);
    this.#hold = options.hold ?? false;
    this.#items = cues.slice();
    this.#index = -1;
    this.#outcomes = [];
    this.#active = this.#items.length > 0;
    this.#generation += 1;
    this.#publish();
    if (!this.#active) {
      this.#handlers.onFinished?.();
      return this.#outcomes;
    }
    const outcomes = this.#outcomes;
    // Resolves when the sequence really ends: run out, or cancelled. Next and
    // Previous restart the run loop, so awaiting one loop is not enough.
    const done = new Promise<void>((resolve) => {
      this.#settle = resolve;
    });
    const promise = this.#run(this.#generation);
    this.#runPromise = promise;
    await done;
    return outcomes;
  }

  #settle: (() => void) | null = null;

  #finish(): void {
    const settle = this.#settle;
    this.#settle = null;
    settle?.();
  }

  /** End the current cue and the rest of the queue. */
  cancel(notify = true): void {
    if (!this.#active && this.#runPromise === null) return;
    this.#generation += 1;
    this.#runner.cancel?.();
    const current = this.#items[this.#index];
    // Record before clearing: the in-flight run exits without reporting.
    if (this.#active && current) this.#outcomes[this.#index] = 'cancelled';
    this.#active = false;
    if (notify) {
      if (current) this.#handlers.onSkipped?.(current, this.#index, 'cancelled');
      this.#handlers.onFinished?.();
    }
    this.#publish();
    this.#runPromise = null;
    this.#finish();
  }

  /** Skip the current cue and start the next one. */
  next(): void {
    if (!this.#active) return;
    this.#runner.cancel?.();
    this.#generation += 1;
    const generation = this.#generation;
    void this.#run(generation);
  }

  /** Replay the previous cue when a sequence is active. */
  previous(): void {
    if (!this.#active || this.#index <= 0) return;
    this.#runner.cancel?.();
    this.#generation += 1;
    this.#index -= 2;
    void this.#run(this.#generation);
  }

  async wait(): Promise<void> {
    await this.#runPromise;
  }

  async #run(generation: number): Promise<void> {
    while (this.#active && generation === this.#generation) {
      this.#index += 1;
      const cue = this.#items[this.#index];
      if (!cue) {
        this.#active = false;
        this.#publish();
        this.#handlers.onFinished?.();
        this.#finish();
        return;
      }
      this.#publish();
      const index = this.#index;
      let played = await this.#attempt(cue, index);
      if (generation !== this.#generation || !this.#active) return;
      if (!played && cue.type === 'video' && cue.fallback) {
        // One bad file must not stop a lineup: show the player's card.
        this.#items[index] = cue.fallback;
        this.#publish();
        this.#handlers.onFallback?.(cue, index);
        played = await this.#attempt(cue.fallback, index);
        if (generation !== this.#generation || !this.#active) return;
      }
      this.#outcomes[index] = played ? 'played' : 'failed';
      if (!played) this.#handlers.onSkipped?.(this.#items[index] ?? cue, index, 'failed');
    }
  }

  async #attempt(cue: Cue, index: number): Promise<boolean> {
    try {
      return await this.#runner.run(cue, index, this.#items.length, this.#hold);
    } catch {
      return false;
    }
  }

  #publish(): void {
    this.#handlers.onState?.(this.state);
  }
}

export function makePlayerCueSequence<T>(
  items: readonly T[],
  toCue: (item: T, index: number) => Cue | null,
): Cue[] {
  return items.map(toCue).filter((cue): cue is Cue => cue !== null);
}
