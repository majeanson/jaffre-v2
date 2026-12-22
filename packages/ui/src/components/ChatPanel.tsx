import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLang, type Lang } from '../i18n.js';
import { ARCADE } from './arcade.js';

const T: Record<
  Lang,
  {
    chat: string;
    messages: string;
    empty: string;
    placeholder: string;
    inputLabel: string;
    send: string;
    slowDown: string;
    quickLabel: string;
    quick: readonly string[];
    watching: string;
    /** System-entry lines — code + name in, sentence out. Kept invariant
     * under fr gender (no "assis(e)"/"déconnecté(e)" agreement): the server
     * has no idea who's masculine or feminine, so every verb here is phrased
     * so it never needs to know either. */
    system: {
      sat: (name: string) => string;
      left: (name: string) => string;
      dropped: (name: string) => string;
      botPlaying: (name: string) => string;
      back: (name: string) => string;
      started: string;
    };
  }
> = {
  en: {
    chat: 'Chat',
    messages: 'Chat messages',
    empty: 'No messages yet.',
    placeholder: 'Message…',
    inputLabel: 'Chat message',
    send: 'Send',
    slowDown: 'Slow down…',
    quickLabel: 'Quick messages',
    quick: [
      '👍',
      '😅',
      '🎉',
      '😮',
      'Nice one!',
      'Good game',
      'Ouch',
      'Your turn',
      'One sec',
      'Sorry',
    ],
    watching: 'watching',
    system: {
      sat: (name) => `${name} sat down.`,
      left: (name) => `${name} left.`,
      dropped: (name) => `${name} dropped.`,
      botPlaying: (name) => `A bot is playing ${name}'s hand.`,
      back: (name) => `${name} is back.`,
      started: 'Game on.',
    },
  },
  fr: {
    chat: 'Clavardage',
    messages: 'Messages du clavardage',
    empty: 'Pas encore de messages.',
    placeholder: 'Message…',
    inputLabel: 'Message de clavardage',
    send: 'Envoyer',
    slowDown: 'Doucement…',
    quickLabel: 'Messages rapides',
    quick: [
      '👍',
      '😅',
      '🎉',
      '😮',
      'Belle passe!',
      'Belle partie',
      'Ayoye',
      'À ton tour',
      'Une minute',
      'Désolé',
    ],
    watching: 'regarde',
    system: {
      sat: (name) => `${name} prend place à la table.`,
      left: (name) => `${name} quitte la table.`,
      dropped: (name) => `${name} a perdu la connexion.`,
      botPlaying: (name) => `Un bot joue la main de ${name}.`,
      back: (name) => `${name} est de retour.`,
      started: 'La partie commence !',
    },
  },
};

export interface ChatMessage {
  readonly from: string;
  readonly text: string;
  readonly at: number;
  /** Sender's seat (0-3), so the name can be coloured like the felt does.
   * Absent for spectators and for entries persisted before this field existed. */
  readonly seat?: number;
  /** A table-moment notice (sat/left/dropped/botPlaying/back/started) rather
   * than a human message — rendered as a muted, centered line instead of a
   * bubble. See @jaffre/protocol's ChatEntry.system for the wire contract. */
  readonly system?: {
    readonly code: 'sat' | 'left' | 'dropped' | 'botPlaying' | 'back' | 'started';
    readonly name?: string;
  };
}

export interface ChatPanelProps {
  readonly entries: readonly ChatMessage[];
  /** Return false to reject the message (e.g. throttled) — shows a "slow down" hint. */
  readonly onSend: (text: string) => boolean;
  /** Extra controls in the send row, after the Send button (e.g. voice). */
  readonly actions?: ReactNode;
}

const MAX_CHARS = 500;

function hhmm(at: number, lang: Lang): string {
  const d = new Date(at);
  return d.toLocaleTimeString(lang === 'fr' ? 'fr-CA' : 'en-CA', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Localize a system entry's code (+ name) into the sentence ChatPanel shows
 * — the server never ships prose, only this. */
function systemLine(t: (typeof T)['en'], system: NonNullable<ChatMessage['system']>): string {
  const name = system.name ?? '';
  switch (system.code) {
    case 'sat':
      return t.system.sat(name);
    case 'left':
      return t.system.left(name);
    case 'dropped':
      return t.system.dropped(name);
    case 'botPlaying':
      return t.system.botPlaying(name);
    case 'back':
      return t.system.back(name);
    case 'started':
      return t.system.started;
  }
}

/** One stable key per entry. The history is capped (100, client and server), so
 * past that every new line drops the oldest: index keys would then rewrite
 * every row, and the live region could re-read the whole list. `at` + sender +
 * text names an entry; the counter only separates exact duplicates. */
function entryKeys(entries: readonly ChatMessage[]): string[] {
  const seen = new Map<string, number>();
  return entries.map((e) => {
    const base = JSON.stringify([e.at, e.from, e.text]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}#${n}`;
  });
}

/** Room text chat: message list + input. Compact — shares space with the log. */
export function ChatPanel({ entries, onSend, actions }: ChatPanelProps) {
  const lang = useLang();
  const t = T[lang];
  const [text, setText] = useState('');
  const [hint, setHint] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [entries.length]);

  useEffect(
    () => () => {
      if (hintTimer.current !== null) clearTimeout(hintTimer.current);
    },
    [],
  );

  /** Send a canned phrase straight out — same throttle path as typing, so a
   * tap-happy player gets the same "slow down" hint. */
  const sendQuick = (phrase: string) => {
    if (onSend(phrase)) setHint(false);
    else {
      setHint(true);
      if (hintTimer.current !== null) clearTimeout(hintTimer.current);
      hintTimer.current = setTimeout(() => setHint(false), 1500);
    }
  };

  const submit = () => {
    const trimmed = text.trim();
    if (trimmed === '') return;
    if (onSend(trimmed)) {
      setText('');
      setHint(false);
    } else {
      setHint(true);
      if (hintTimer.current !== null) clearTimeout(hintTimer.current);
      hintTimer.current = setTimeout(() => setHint(false), 1500);
    }
  };

  const keys = entryKeys(entries);

  return (
    <div data-testid="chat-panel" className={`${ARCADE.panel} flex w-full flex-col gap-1.5 p-2`}>
      <div className="flex items-center justify-between px-1">
        <span className="text-[11px] font-semibold uppercase tracking-widest text-(--color-ap-muted)">
          {t.chat}
        </span>
      </div>
      <div
        ref={listRef}
        data-testid="chat-messages"
        // A log is implicitly a polite live region: new lines are announced.
        role="log"
        aria-label={t.messages}
        tabIndex={0}
        // Desktop gets a taller list and one type-size up (12→14px): the
        // popover floats over an empty stretch of felt there, so the room
        // spent on legibility costs nothing — the phone bottom sheet keeps
        // the compact scale.
        className="h-32 space-y-0.5 overflow-y-auto px-1 text-xs leading-5 text-(--color-ap-text) sm:h-48 sm:text-sm sm:leading-6"
      >
        {entries.length === 0 && <p className="text-(--color-ap-muted)">{t.empty}</p>}
        {entries.map((e, i) =>
          e.system !== undefined ? (
            // Table narration, not a person talking — muted, centered, no
            // name/timestamp bubble, so it reads as the room's own voice.
            <p
              key={keys[i]}
              className="my-1.5 text-center text-[11px] text-(--color-ap-muted) sm:text-xs"
            >
              {systemLine(t, e.system)}
            </p>
          ) : (
            <p key={keys[i]} className="break-words">
              <span className="tabular-nums text-(--color-ap-muted)">{hhmm(e.at, lang)}</span>{' '}
              <span
                className="font-bold text-(--color-ap-violet-soft)"
                style={
                  typeof e.seat === 'number'
                    ? { color: e.seat % 2 === 0 ? 'var(--color-team-a)' : 'var(--color-team-b)' }
                    : undefined
                }
              >
                {e.from}
              </span>
              {/* A seatless entry is a spectator's — the only other kind of
                  seatless line is a system one, handled in the branch above. */}
              {e.seat === undefined && (
                <span className="text-[10px] text-(--color-ap-muted)"> ({t.watching})</span>
              )}{' '}
              <span>{e.text}</span>
            </p>
          ),
        )}
      </div>
      {/* One tap to say the usual things: free-text-only chat is a wall on a
          phone mid-trick, and canned phrases keep the room civil. */}
      <div
        role="group"
        aria-label={t.quickLabel}
        data-testid="chat-quick"
        className="flex flex-wrap gap-1 px-1"
      >
        {t.quick.map((phrase) => (
          <button
            key={phrase}
            type="button"
            onClick={() => sendQuick(phrase)}
            className="cursor-pointer rounded-(--radius-ap-control) border-2 border-(--color-ap-ink) bg-(--color-ap-panel) px-1.5 py-0.5 text-[11px] text-(--color-ap-text) hover:bg-(--color-ap-panel-hover) sm:px-2 sm:py-1 sm:text-xs"
          >
            {phrase}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-wrap items-center gap-1.5"
      >
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_CHARS}
          placeholder={t.placeholder}
          aria-label={t.inputLabel}
          data-testid="chat-input"
          className="min-w-0 flex-1 rounded-(--radius-ap-control) border-2 border-(--color-ap-ink) bg-(--color-ap-ground) px-2.5 py-1.5 text-xs text-(--color-ap-text) placeholder:text-(--color-ap-muted)"
        />
        <button
          type="submit"
          className="cursor-pointer rounded-(--radius-ap-control) border-2 border-(--color-ap-ink) bg-(--color-ap-panel) px-3 py-1.5 font-arcade-display text-[0.7em] uppercase tracking-wide text-(--color-ap-text) shadow-(--shadow-ap-sm) transition-[transform,box-shadow] duration-(--duration-flick) hover:bg-(--color-ap-panel-hover) active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
        >
          {t.send}
        </button>
        {/* Voice (or other controls) live in the send row; the live voice bar
            wraps to its own full-width line when it grows chips. */}
        {actions}
      </form>
      {/* Stays mounted so the hint is announced when its text appears. While
          empty it is out of flow, so the panel's flex gap never counts it
          (not display:none, which would take it out of the a11y tree). */}
      <p
        role="status"
        data-testid="chat-hint"
        className="px-1 text-[11px] text-(--color-ap-gold) empty:absolute"
      >
        {hint && t.slowDown}
      </p>
    </div>
  );
}
