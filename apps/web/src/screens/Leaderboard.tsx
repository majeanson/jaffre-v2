import { useEffect, useState } from 'react';
import { AvatarChip, PixelWave, useLang, type Lang } from '@jaffre/ui';
import {
  fetchLeaderboard,
  fetchMonthlyLeaderboard,
  type Leaderboard as LeaderboardData,
  type MonthlyLeaderboard,
} from '../net/history.js';
import { MetaHeader } from '../components/MetaHeader.js';
import { MetaNav } from '../components/MetaNav.js';
import { ShellNote } from '../components/ShellNote.js';

export interface LeaderboardProps {
  readonly onLeave: () => void;
  /** Scene viewer: staged data so the screen renders without the network. */
  readonly demo?: LeaderboardData;
  /** Scene viewer: staged monthly board, mounted on that tab. */
  readonly demoMonth?: MonthlyLeaderboard;
}

const T: Record<
  Lang,
  {
    title: string;
    home: string;
    loading: string;
    error: string;
    retry: string;
    empty: string;
    you: string;
    games: (n: number) => string;
    allTime: string;
    thisMonth: string;
    monthEmpty: string;
    winCount: (n: number) => string;
    /** "of N played · +M net" — replaces the old bare "of N played": a win
     * count with no margin can't tell a squeaker from a rout. */
    monthSub: (games: number, net: number) => string;
    lastMonth: string;
    headToHead: (name: string) => string;
  }
> = {
  en: {
    title: 'Leaderboard',
    home: 'Home',
    loading: 'Loading…',
    error: "Couldn't load the leaderboard.",
    retry: 'Retry',
    empty: 'No ranked players yet. Play 10 online games to join the ladder.',
    you: 'You',
    games: (n) => `${String(n)} games`,
    allTime: 'All-time',
    thisMonth: 'This month',
    monthEmpty: 'No games finished this month yet. Play one and you are on the board.',
    winCount: (n) => (n === 1 ? '1 win' : `${String(n)} wins`),
    monthSub: (games, net) =>
      `of ${String(games)} played · ${net >= 0 ? '+' : ''}${String(net)} net`,
    lastMonth: 'Last month →',
    headToHead: (name) => `Head to head with ${name}`,
  },
  fr: {
    title: 'Classement',
    home: 'Accueil',
    loading: 'Chargement…',
    error: 'Impossible de charger le classement.',
    retry: 'Réessayer',
    empty: 'Aucun joueur classé. Joue 10 parties en ligne pour entrer au classement.',
    you: 'Toi',
    games: (n) => `${String(n)} parties`,
    allTime: 'À vie',
    thisMonth: 'Ce mois-ci',
    monthEmpty: 'Aucune partie terminée ce mois-ci. Joues-en une et tu es au tableau.',
    winCount: (n) => (n === 1 ? '1 victoire' : `${String(n)} victoires`),
    monthSub: (games, net) =>
      `sur ${String(games)} jouées · ${net >= 0 ? '+' : ''}${String(net)} net`,
    lastMonth: 'Le mois dernier →',
    headToHead: (name) => `Face à face avec ${name}`,
  },
};

/** 'YYYY-MM' for the UTC calendar month `monthsAgo` months before the one
 * containing `nowMs` — pure so it needs no test of its own beyond what reads
 * it (Date.UTC normalizes an out-of-range month, so December underflow from
 * January just works). */
function monthKeyOffset(nowMs: number, monthsAgo: number): string {
  const d = new Date(nowMs);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - monthsAgo, 1));
  return `${String(target.getUTCFullYear())}-${String(target.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The global skill ladder — top-rated players, with the caller's own row
 * pinned below when they rank outside the visible top. */
export function Leaderboard({ onLeave, demo, demoMonth }: LeaderboardProps) {
  const lang = useLang();
  const t = T[lang];
  const [board, setBoard] = useState<LeaderboardData | null>(demo ?? null);
  const [error, setError] = useState(false);
  const [period, setPeriod] = useState<'all' | 'month'>(demoMonth !== undefined ? 'month' : 'all');
  const [month, setMonth] = useState<MonthlyLeaderboard | null>(demoMonth ?? null);
  const [monthError, setMonthError] = useState(false);
  // Bumped by each board's own Retry. They re-run the read effects rather than
  // fetching on their own, so a retry sits behind the same `live` guard.
  const [boardAttempt, setBoardAttempt] = useState(0);
  const [monthAttempt, setMonthAttempt] = useState(0);
  // undefined = the current month. Set by the "Last month →" link, which only
  // ever flips ONE month back — see monthKeyOffset above.
  const [monthKey, setMonthKey] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (demo !== undefined) return;
    let live = true;
    setError(false);
    fetchLeaderboard()
      .then((b) => live && setBoard(b))
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, [demo, boardAttempt]);

  // Fetched lazily: most visits only ever look at one of the two boards, and
  // the monthly query is a GROUP BY over the month's games. Re-fires whenever
  // `monthKey` changes (the "Last month →" flip resets `month` to null below).
  useEffect(() => {
    if (demo !== undefined || period !== 'month' || month !== null) return;
    let live = true;
    // Coming back to the tab after a failure is a new load too: without this
    // the old error stays up over the board that load brings.
    setMonthError(false);
    fetchMonthlyLeaderboard(monthKey)
      .then((m) => live && setMonth(m))
      .catch(() => live && setMonthError(true));
    return () => {
      live = false;
    };
  }, [demo, period, month, monthKey, monthAttempt]);

  const meId = board?.you?.id ?? null;
  const topHasYou = meId !== null && (board?.top.some((r) => r.id === meId) ?? false);

  /** Which month is on screen, as a real name ("July" / "juillet") rather
   * than the generic "This month" tab label — D6. UTC, same as the query
   * itself (monthStart/monthEnd), so the name can't disagree with which
   * games are actually on the board. */
  const monthLabel = (() => {
    const now = Date.now();
    const [y, m] =
      monthKey !== undefined
        ? monthKey.split('-').map(Number)
        : [new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1];
    const of = new Date(Date.UTC(y as number, (m as number) - 1, 1));
    return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-CA' : 'en-CA', {
      month: 'long',
      timeZone: 'UTC',
    }).format(of);
  })();

  /** Flip to (or back from) the archived view — resets `month` to null so the
   * fetch effect above re-fires for the new key. Not offered from inside a
   * staged scene: a demo board is a frozen snapshot, and there is no server
   * behind it to answer a second fetch. */
  const setArchived = (key: string | undefined): void => {
    setMonthKey(key);
    setMonth(null);
    setMonthError(false);
  };

  return (
    <main className="min-h-full overflow-y-auto bg-(--color-ap-ground) p-6 pt-[min(11vh,7rem)] text-(--color-ap-text) max-sm:p-4">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <MetaHeader title={t.title} homeLabel={t.home} onLeave={onLeave} />

        <MetaNav current="leaderboard" />

        {/* Two questions, not two ladders. All-time is the skill record and
            takes 10 rated games to enter — a board a newcomer cannot appear on
            for a week. This month is who has WON the most since the 1st, open
            from your first finished game, and it renews on its own so level 20
            isn't the end of the road. No Elo reset: with a small pool a reset
            punishes everyone and throws away the all-time record. */}
        <nav className="flex gap-2" aria-label={t.title}>
          {(['all', 'month'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setPeriod(p);
                // Re-selecting "This month" always lands back on the CURRENT
                // month — the one way back from the archived view besides
                // the link itself.
                if (p === 'month' && monthKey !== undefined) setArchived(undefined);
              }}
              aria-current={period === p}
              className={`rounded-(--radius-ap-control) border-2 border-(--color-ap-ink) px-[0.7em] py-[0.25em] font-arcade-ui text-[0.78em] uppercase tracking-wide shadow-(--shadow-ap-sm) ${
                period === p
                  ? 'bg-(--color-ap-violet) text-(--color-ap-ink)'
                  : 'bg-(--color-ap-panel) text-(--color-ap-muted)'
              }`}
            >
              {p === 'all' ? t.allTime : t.thisMonth}
            </button>
          ))}
        </nav>

        {period === 'month' ? (
          monthError ? (
            <LoadFailed
              message={t.error}
              retryLabel={t.retry}
              onRetry={() => setMonthAttempt((n) => n + 1)}
            />
          ) : month === null ? (
            <ShellNote>
              <PixelWave label={t.loading} />
            </ShellNote>
          ) : (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-arcade-display text-[0.9em] uppercase tracking-wide text-(--color-ap-muted)">
                  {monthLabel}
                </h2>
                {/* Only offered from the CURRENT month, and never inside a
                    staged scene (see setArchived's own comment) — one step
                    back is all this link ever takes. */}
                {monthKey === undefined && demoMonth === undefined && (
                  <button
                    type="button"
                    onClick={() => setArchived(monthKeyOffset(Date.now(), 1))}
                    className="shrink-0 font-arcade-ui text-[0.8em] text-(--color-ap-muted) underline decoration-dotted underline-offset-2 hover:text-(--color-ap-text)"
                  >
                    {t.lastMonth}
                  </button>
                )}
              </div>
              {month.top.length === 0 ? (
                <ShellNote>{t.monthEmpty}</ShellNote>
              ) : (
                <ol className="flex flex-col gap-2">
                  {month.top.map((row) => (
                    <Row
                      key={row.id}
                      rank={row.rank}
                      row={row}
                      mine={month.you?.id === row.id}
                      youLabel={t.you}
                      metric={t.winCount(row.wins)}
                      sub={t.monthSub(row.games, row.net)}
                      headToHeadLabel={t.headToHead}
                    />
                  ))}
                </ol>
              )}
            </>
          )
        ) : error ? (
          <LoadFailed
            message={t.error}
            retryLabel={t.retry}
            onRetry={() => setBoardAttempt((n) => n + 1)}
          />
        ) : board === null ? (
          <ShellNote>
            <PixelWave label={t.loading} />
          </ShellNote>
        ) : board.top.length === 0 ? (
          <ShellNote>{t.empty}</ShellNote>
        ) : (
          <ol className="flex flex-col gap-2">
            {board.top.map((row, i) => (
              <Row
                key={row.id}
                rank={i + 1}
                row={row}
                mine={row.id === meId}
                youLabel={t.you}
                metric={String(Math.round(row.rating))}
                sub={t.games(row.ratingGames)}
                headToHeadLabel={t.headToHead}
              />
            ))}
            {board.you != null && !topHasYou && (
              <>
                <li className="py-1 text-center font-arcade-display text-(--color-ap-muted)">
                  ···
                </li>
                <Row
                  rank={board.you.rank}
                  row={board.you}
                  mine
                  youLabel={t.you}
                  metric={String(Math.round(board.you.rating))}
                  sub={t.games(board.you.ratingGames)}
                  headToHeadLabel={t.headToHead}
                />
              </>
            )}
          </ol>
        )}
      </div>
    </main>
  );
}

/** A board that failed to load, with its way back — same look as the Deal
 * Board's and Awards' own. */
function LoadFailed({
  message,
  retryLabel,
  onRetry,
}: {
  readonly message: string;
  readonly retryLabel: string;
  readonly onRetry: () => void;
}) {
  return (
    <ShellNote className="flex flex-col items-center gap-2">
      <p data-testid="leaderboard-failed">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="font-arcade-ui text-[0.8em] text-(--color-ap-muted) underline decoration-dotted underline-offset-2 hover:text-(--color-ap-text)"
      >
        {retryLabel}
      </button>
    </ShellNote>
  );
}

/**
 * One ladder row. Takes its two numbers as ALREADY-FORMATTED strings so the
 * all-time board (rating / games) and the monthly one (wins / net) share the
 * row instead of forking it — the layout is the same question either way.
 *
 * Someone else's row is a LINK into their head-to-head: `row.id` on both
 * boards is already the public id that `#h2h/<pid>` takes (see
 * routes/leaderboard.ts — it hashes the uid on the way out), and a ladder row
 * naming a player above you raises exactly one question. Your own row isn't a
 * link: your record against yourself is not a thing.
 */
function Row({
  rank,
  row,
  mine,
  youLabel,
  metric,
  sub,
  headToHeadLabel,
}: {
  readonly rank: number;
  readonly row: {
    readonly id: string;
    readonly name: string;
    readonly color: string | null;
    readonly paint?: string | null | undefined;
  };
  readonly mine: boolean;
  readonly youLabel: string;
  readonly metric: string;
  readonly sub: string;
  readonly headToHeadLabel: (name: string) => string;
}) {
  const inner = (
    <>
      <span className="w-[2ch] shrink-0 text-right font-arcade-display text-[1.1em] text-(--color-ap-gold)">
        {rank}
      </span>
      <AvatarChip
        name={row.name}
        color={row.color ?? undefined}
        paint={row.paint ?? null}
        size="sm"
      />
      <span className="min-w-0 flex-1 truncate font-arcade-ui text-(--color-ap-text)">
        {row.name}
        {mine && (
          <span className="ml-[0.5em] font-arcade-display text-[0.7em] uppercase text-(--color-ap-violet-soft)">
            {youLabel}
          </span>
        )}
      </span>
      <span className="shrink-0 text-right">
        <span className="block font-arcade-display text-[1.05em] text-(--color-ap-text)">
          {metric}
        </span>
        <span className="block font-arcade-ui text-[0.7em] text-(--color-ap-muted)">{sub}</span>
      </span>
    </>
  );
  const shell = `flex items-center gap-3 rounded-(--radius-ap-card) border-2 border-(--color-ap-ink) px-[0.9em] py-[0.6em] shadow-(--shadow-ap-sm) ${
    mine ? 'bg-(--color-ap-violet)/15' : 'bg-(--color-ap-panel)'
  }`;
  if (mine) return <li className={shell}>{inner}</li>;
  return (
    <li>
      <a
        href={`#h2h/${row.id}`}
        className={`${shell} transition-colors hover:bg-(--color-ap-panel-hover)`}
      >
        {inner}
        {/* An sr-only suffix, NOT an aria-label: a label would REPLACE the row's
            own text as the link's accessible name, so a screen reader tabbing
            the ladder would hear "head to head with Ginette" and lose the rank
            and rating the row exists to state. */}
        <span className="sr-only">{headToHeadLabel(row.name)}</span>
      </a>
    </li>
  );
}
