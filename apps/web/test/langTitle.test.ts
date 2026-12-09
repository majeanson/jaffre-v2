import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from '../src/lang.js';

// vitest runs this suite in node (no DOM), so stub just the globals lang.ts
// touches: localStorage, document (lang attribute + title) and location.
let doc: { title: string; documentElement: { lang: string } };

function at(pathname: string): void {
  vi.stubGlobal('location', { pathname });
}

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  doc = { title: 'Jaffre · 4-player card game', documentElement: { lang: 'en' } };
  vi.stubGlobal('document', doc);
  at('/');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('document title follows the language', () => {
  it('sets the French title for fr', () => {
    applyLang('fr');
    expect(doc.title).toBe('Jaffre · jeu de cartes à 4');
    expect(doc.documentElement.lang).toBe('fr-CA');
  });

  it('sets the English title for en', () => {
    applyLang('fr');
    applyLang('en');
    expect(doc.title).toBe('Jaffre · 4-player card game');
    expect(doc.documentElement.lang).toBe('en');
  });

  it('leaves the server-written share title alone under /join/', () => {
    at('/join/early-newt-os');
    doc.title = 'Join my Jaffre table';
    applyLang('fr');
    expect(doc.title).toBe('Join my Jaffre table');
    // The lang attribute still follows.
    expect(doc.documentElement.lang).toBe('fr-CA');
  });
});
