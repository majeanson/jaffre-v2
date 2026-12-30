import type { Lang } from '@jaffre/ui';
import type { Route } from './App.js';

/** Routes named by a plain string. A new route kind lands here by default, so
 * T below fails typecheck until it has a title in both languages. */
type NamedKind = Exclude<Route['kind'], 'home' | 'scenes' | 'room'>;

/** Each name is the one its screen already shows (its heading, where it has
 * one) — reword them together. `home` is a whole title, not a screen name: the
 * English one is index.html's own <title> (routeTitle.test.ts pins the two). */
const T: Record<
  Lang,
  { home: string; room: (code: string) => string; screens: Record<NamedKind, string> }
> = {
  en: {
    home: 'Jaffre · 4-player card game',
    room: (code) => `Room ${code}`,
    screens: {
      practice: 'Practice',
      corner: 'Your corner',
      stats: 'Your record',
      awards: 'Awards',
      journey: 'Journey',
      leaderboard: 'Leaderboard',
      lobby: 'Public tables',
      collection: 'Collection',
      paint: 'Paint Studio',
      h2h: 'Head to head',
      replay: 'Replay',
      hand: 'Check this play',
      dealboard: 'Deal Board',
    },
  },
  fr: {
    home: 'Jaffre · jeu de cartes à 4',
    room: (code) => `Salon ${code}`,
    screens: {
      practice: 'Pratique',
      corner: 'Ton coin',
      stats: 'Ton record',
      awards: 'Récompenses',
      journey: 'Parcours',
      leaderboard: 'Classement',
      lobby: 'Tables publiques',
      collection: 'Collection',
      paint: 'Atelier pixel',
      h2h: 'Face à face',
      replay: 'Reprise',
      hand: 'Essaie cette main',
      dealboard: 'Tableau des donnes',
    },
  },
};

/** The document title for a route. Never carries a player's name: titles end
 * up in browser history and on shared screens. */
export function routeTitle(route: Route, lang: Lang): string {
  const t = T[lang];
  switch (route.kind) {
    case 'home': // a bad link lands here too
    case 'scenes': // dev only
      return t.home;
    case 'room':
      return `${t.room(route.code)} · Jaffre`;
    default:
      return `${t.screens[route.kind]} · Jaffre`;
  }
}
