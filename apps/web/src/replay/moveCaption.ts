import type { Lang } from '@jaffre/ui';
import { announce } from '../a11y/announcer.js';
import type { ReplayMove } from './buildFrames.js';

const T: Record<Lang, { deal: string; newRound: string; corrupt: (n: number) => string }> = {
  en: {
    deal: 'Deal',
    newRound: 'New round',
    corrupt: (n) => `Corrupt log at action ${String(n)}`,
  },
  fr: {
    deal: 'Distribution',
    newRound: 'Nouvelle ronde',
    corrupt: (n) => `Partie illisible à partir du coup ${String(n)}`,
  },
};

/**
 * The replay bar's caption for one move. Bids and plays borrow the live game
 * log's sentences, so the two can never word the same move differently — minus
 * the final period, which a caption doesn't carry.
 */
export function moveCaption(move: ReplayMove, names: readonly string[], lang: Lang): string {
  const t = T[lang];
  if (move.kind === 'deal') return t.deal;
  if (move.kind === 'corrupt') return t.corrupt(move.actionNumber);
  const { action } = move;
  if (action.type === 'continue') return t.newRound;
  const sentence =
    action.type === 'place_bid'
      ? announce({ type: 'bid_placed', seat: action.seat, choice: action.choice }, names, lang)
      : announce({ type: 'card_played', seat: action.seat, card: action.card }, names, lang);
  return sentence.replace(/\.$/, '');
}
