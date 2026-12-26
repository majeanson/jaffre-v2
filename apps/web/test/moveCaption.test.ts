import { describe, expect, it } from 'vitest';
import type { Action } from '@jaffre/engine';
import { buildFrames, type ReplayMove } from '../src/replay/buildFrames.js';
import { moveCaption } from '../src/replay/moveCaption.js';

const act = (action: Action): ReplayMove => ({ kind: 'action', action });

const pass = act({ type: 'place_bid', seat: 1, choice: { kind: 'pass' } });
const bid = act({
  type: 'place_bid',
  seat: 1,
  choice: { kind: 'bid', value: 8, sansAtout: false },
});
const sansAtout = act({
  type: 'place_bid',
  seat: 1,
  choice: { kind: 'bid', value: 8, sansAtout: true },
});
const play = act({ type: 'play_card', seat: 1, card: { suit: 'red', value: 5 } });
const newRound = act({ type: 'continue' });

// The roster Replay.tsx builds: stored names, or its own per-language fallback.
const NAMED = ['Marcel', 'Ginette', 'Réal', 'Lise'];
const FALLBACK = {
  en: ['Player 1', 'Player 2', 'Player 3', 'Player 4'],
  fr: ['Joueur 1', 'Joueur 2', 'Joueur 3', 'Joueur 4'],
};

describe('moveCaption', () => {
  for (const [who, names] of [
    ['Ginette', NAMED],
    ['Player 2', FALLBACK.en],
  ] as const) {
    it(`words every move in English for ${who}`, () => {
      expect(moveCaption(pass, names, 'en')).toBe(`${who} passes`);
      expect(moveCaption(bid, names, 'en')).toBe(`${who} bids 8`);
      expect(moveCaption(sansAtout, names, 'en')).toBe(`${who} bids 8 sans atout`);
      expect(moveCaption(play, names, 'en')).toBe(`${who} plays red 5`);
      expect(moveCaption(newRound, names, 'en')).toBe('New round');
    });
  }

  for (const [who, names] of [
    ['Ginette', NAMED],
    ['Joueur 2', FALLBACK.fr],
  ] as const) {
    it(`words every move in French for ${who}`, () => {
      expect(moveCaption(pass, names, 'fr')).toBe(`${who} passe`);
      expect(moveCaption(bid, names, 'fr')).toBe(`${who} mise 8`);
      expect(moveCaption(sansAtout, names, 'fr')).toBe(`${who} mise 8 sans atout`);
      expect(moveCaption(play, names, 'fr')).toBe(`${who} joue le 5 rouge`);
      expect(moveCaption(newRound, names, 'fr')).toBe('Nouvelle ronde');
    });
  }

  it('words the deal and a corrupt log in both languages', () => {
    const corrupt: ReplayMove = { kind: 'corrupt', actionNumber: 3 };
    expect(moveCaption({ kind: 'deal' }, NAMED, 'en')).toBe('Deal');
    expect(moveCaption({ kind: 'deal' }, NAMED, 'fr')).toBe('Distribution');
    expect(moveCaption(corrupt, NAMED, 'en')).toBe('Corrupt log at action 3');
    expect(moveCaption(corrupt, NAMED, 'fr')).toBe('Partie illisible à partir du coup 3');
  });
});

describe('buildFrames moves', () => {
  it('carries the deal, each action, then the corrupt action’s number', () => {
    // Seat 0 deals, so seat 1 opens the bidding — and may not bid twice.
    const open: Action = { type: 'place_bid', seat: 1, choice: { kind: 'pass' } };
    expect(buildFrames(1, [open, open], 0).map((f) => f.move)).toEqual([
      { kind: 'deal' },
      { kind: 'action', action: open },
      { kind: 'corrupt', actionNumber: 2 },
    ]);
  });
});
