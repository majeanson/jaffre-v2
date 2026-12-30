import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from '../src/lang.js';

// vitest runs this suite in node (no DOM), so stub just the globals lang.ts
// touches: localStorage and document.
let doc: { title: string; documentElement: { lang: string } };

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  doc = { title: 'Leaderboard · Jaffre', documentElement: { lang: 'en' } };
  vi.stubGlobal('document', doc);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('switching language', () => {
  it('stamps the lang attribute', () => {
    applyLang('fr');
    expect(doc.documentElement.lang).toBe('fr-CA');
    applyLang('en');
    expect(doc.documentElement.lang).toBe('en');
  });

  it('leaves the title to the route (routeTitle.ts)', () => {
    applyLang('fr');
    expect(doc.title).toBe('Leaderboard · Jaffre');
  });
});
