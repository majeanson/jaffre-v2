import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Route } from '../src/App.js';
import { routeTitle } from '../src/routeTitle.js';

/** One route of every kind. */
const ROUTES: { [K in Route['kind']]: Extract<Route, { kind: K }> } = {
  home: { kind: 'home', badLink: null },
  practice: { kind: 'practice', seed: null },
  room: { kind: 'room', code: 'early-newt-os', watching: false },
  scenes: { kind: 'scenes', id: null },
  corner: { kind: 'corner' },
  stats: { kind: 'stats' },
  awards: { kind: 'awards' },
  journey: { kind: 'journey' },
  leaderboard: { kind: 'leaderboard' },
  lobby: { kind: 'lobby' },
  collection: { kind: 'collection', focus: null },
  paint: { kind: 'paint' },
  h2h: { kind: 'h2h', pid: '0123456789abcdef' },
  replay: { kind: 'replay', gameId: 'g1' },
  hand: { kind: 'hand', position: { gameId: 'g1', actionIndex: 0, seat: 0 } },
  dealboard: { kind: 'dealboard' },
};

describe.each(['en', 'fr'] as const)('route titles (%s)', (lang) => {
  const home = routeTitle(ROUTES.home, lang);
  // The dev-only scenes route shares Home's title on purpose.
  const screens = Object.values(ROUTES).filter((r) => r.kind !== 'home' && r.kind !== 'scenes');

  it.each(screens)('$kind reads "<Screen> · Jaffre"', (route) => {
    expect(routeTitle(route, lang)).toMatch(/^(?!undefined)\S.* · Jaffre$/);
  });

  it('gives every screen its own title', () => {
    const titles = [home, ...screens.map((r) => routeTitle(r, lang))];
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('keeps the home title for scenes and bad links', () => {
    expect(routeTitle(ROUTES.scenes, lang)).toBe(home);
    expect(routeTitle({ kind: 'home', badLink: '#nope' }, lang)).toBe(home);
  });
});

describe('home and room titles', () => {
  it('home matches the <title> index.html ships', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(routeTitle(ROUTES.home, 'en')).toBe(/<title>(.*)<\/title>/.exec(html)?.[1]);
    expect(routeTitle(ROUTES.home, 'fr')).toBe('Jaffre · jeu de cartes à 4');
  });

  it('a room is named by its code', () => {
    expect(routeTitle(ROUTES.room, 'en')).toBe('Room early-newt-os · Jaffre');
    expect(routeTitle(ROUTES.room, 'fr')).toBe('Salon early-newt-os · Jaffre');
  });
});
