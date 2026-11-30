/** Native storage adapter for the machine-local recovery snapshot. */

import { native } from './native.js';
import {
  parseRecoverySnapshot,
  serializeRecoverySnapshot,
  type RecoverySnapshot,
} from './recovery.js';

export async function readRecoverySnapshot(): Promise<RecoverySnapshot | null> {
  try {
    const raw = await native().loadRecovery();
    const snapshot = parseRecoverySnapshot(raw);
    if (snapshot) return snapshot;
    // Corrupt or obsolete recovery is disposable. It must never block startup.
    await native()
      .clearRecovery()
      .catch(() => undefined);
    return null;
  } catch {
    return null;
  }
}

export async function writeRecoverySnapshot(snapshot: RecoverySnapshot): Promise<void> {
  await native().saveRecovery(JSON.parse(serializeRecoverySnapshot(snapshot)));
}

export async function discardRecoverySnapshot(): Promise<void> {
  await native()
    .clearRecovery()
    .catch(() => undefined);
}
