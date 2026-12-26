import { applyAction, createGame, viewFor } from '@jaffre/engine';
import type { Action, RoundSummary, SeatView, Viewer } from '@jaffre/engine';

/**
 * What produced a frame, as data: the wording (language, player names) belongs
 * to the screen — see moveCaption.ts. `actionNumber` is 1-based.
 */
export type ReplayMove =
  | { readonly kind: 'deal' }
  | { readonly kind: 'action'; readonly action: Action }
  | { readonly kind: 'corrupt'; readonly actionNumber: number };

/**
 * One rendered frame of a replay: the redacted view for the chosen seat, the
 * round summaries accrued so far (so the recap populates at game_over), and
 * the move that led here, for the control bar's caption.
 */
export interface ReplayFrame {
  readonly view: SeatView;
  readonly summaries: readonly RoundSummary[];
  readonly move: ReplayMove;
}

/** A pathological log guard — real games are a few hundred actions. */
const MAX_ACTIONS = 10_000;

/**
 * Fold the action log over a fresh game, snapshotting the view after every
 * action (frame 0 is the initial deal). Deterministic — the same seed + log
 * reproduces the game exactly, per seat. Stops with an error frame if the log
 * is corrupt rather than throwing mid-replay.
 */
export function buildFrames(
  seed: number,
  actions: readonly Action[],
  viewer: Viewer,
): readonly ReplayFrame[] {
  if (actions.length > MAX_ACTIONS) {
    throw new Error(`Replay too long: ${String(actions.length)} actions`);
  }
  let state = createGame(seed);
  const summaries: RoundSummary[] = [];
  const frames: ReplayFrame[] = [
    { view: viewFor(state, viewer), summaries: [], move: { kind: 'deal' } },
  ];
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    if (action === undefined) break;
    const result = applyAction(state, action);
    if (!result.ok) {
      frames.push({
        view: viewFor(state, viewer),
        summaries: [...summaries],
        move: { kind: 'corrupt', actionNumber: i + 1 },
      });
      break;
    }
    // The engine resolves a trick the instant the 4th card lands, so the
    // post-action state has an empty currentTrick. Re-show the completed
    // trick on this frame so the 4th card is actually visible.
    const completedTrick =
      action.type === 'play_card' && state.currentTrick.length === 3
        ? [...state.currentTrick, { seat: action.seat, card: action.card }]
        : null;
    state = result.state;
    for (const e of result.events) if (e.type === 'round_scored') summaries.push(e.summary);
    const view = viewFor(state, viewer);
    frames.push({
      view: completedTrick === null ? view : { ...view, currentTrick: completedTrick },
      summaries: [...summaries],
      move: { kind: 'action', action },
    });
  }
  return frames;
}
