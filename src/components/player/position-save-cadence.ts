export type PositionSaveState = { lastSample: number; lastSampleAt: number; lastSaved: number; savedAt: number };

export const POSITION_SAVE_INTERVAL_MS = 2000;
export const POSITION_SAMPLE_INTERVAL_MS = 250;
const SEEK_JUMP_SECONDS = 1.5;

/** Position ticks are frequent; only persist at a two-second cadence or after a seek. */
export function samplePositionSave(now: number, position: number, state: PositionSaveState | null): { save: boolean; next: PositionSaveState } {
  if (!state) {
    return { save: position > 0, next: { lastSample: position, lastSampleAt: now, lastSaved: position, savedAt: now } };
  }
  const elapsed = Math.max(0, (now - state.lastSampleAt) / 1000);
  const movement = Math.abs(position - state.lastSample);
  const seeked = movement > Math.max(SEEK_JUMP_SECONDS, elapsed + 1);
  const due = now - state.savedAt >= POSITION_SAVE_INTERVAL_MS && Math.abs(position - state.lastSaved) >= 1;
  // Ignore only the initial zero before playback has produced a position. A user
  // seeking back to the beginning must replace an older saved playhead with 0.
  const hasMeaningfulPosition = position > 0 || state.lastSaved > 0;
  const save = hasMeaningfulPosition && (seeked || due) && Math.abs(position - state.lastSaved) >= 1;
  return {
    save,
    next: save
      ? { lastSample: position, lastSampleAt: now, lastSaved: position, savedAt: now }
      : { ...state, lastSample: position, lastSampleAt: now },
  };
}
