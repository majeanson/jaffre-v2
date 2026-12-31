import { Cta, WordPlate, useLang, type Lang } from '@jaffre/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  fetchAuthMethods,
  getGuestToken,
  getLinks,
  getRecoveryCode,
  googleLoginUrl,
  isLinked,
  recoverIdentity,
  startEmailLogin,
  verifyEmailLogin,
} from '../net/auth.js';
import { playerName, setPlayerName } from '../net/socket.js';
import { leaveAccount } from '../pwa/leaveAccount.js';
import { movePushToSession } from '../pwa/pushClient.js';
import { ICON_BTN_LABELED } from './IconButton.js';
import { IconUser } from './icons.js';
import { useScrollLock } from './useScrollLock.js';
import { useDismissLayer } from '../keys/layers.js';

const T: Record<
  Lang,
  {
    login: string;
    optional: string;
    linked: string;
    linkedTo: (what: string) => string;
    linkedNote: string;
    done: string;
    google: string;
    googleHint: string;
    emailHint: string;
    emailPlaceholder: string;
    sendCode: string;
    sending: string;
    rate: string;
    sendError: string;
    codeSent: (email: string) => string;
    codePlaceholder: string;
    confirm: string;
    checking: string;
    wrong: string;
    expired: string;
    yourWords: string;
    yourWordsHint: string;
    copy: string;
    copied: string;
    haveWords: string;
    wordsHint: string;
    namePlaceholder: string;
    restoring: string;
    restore: string;
    recoverError: string;
    unreachable: string;
    logOut: string;
    logOutConfirm: string;
    logOutHint: string;
    cancel: string;
  }
> = {
  en: {
    login: 'Log in',
    optional:
      "Optional — you're already playing as a guest. Logging in just keeps your name, stats and card skins on any device.",
    linked: 'Linked',
    linkedTo: (what) => `Linked · ${what}`,
    linkedNote: 'Your games follow you — log in with the same account on any device.',
    done: 'Done',
    google: 'Continue with Google',
    googleHint: 'One tap with your Google account — no password.',
    emailHint: "We email you a 6-digit code — type it back here. That's it, no password.",
    emailPlaceholder: 'you@example.com',
    sendCode: 'Send me a code',
    sending: 'Sending…',
    rate: 'Too many codes — try again in a bit.',
    sendError: "Couldn't send the code — try again.",
    codeSent: (email) => `Code sent to ${email} — check your inbox.`,
    codePlaceholder: '6-digit code',
    confirm: 'Confirm',
    checking: 'Checking…',
    wrong: 'Wrong code — check the digits.',
    expired: 'Code expired — send a new one.',
    yourWords: 'Your recovery code',
    yourWordsHint:
      'No account needed — these three words get your name and games back on a new phone. Write them down or copy them somewhere safe.',
    copy: 'Copy',
    copied: 'Copied',
    haveWords: 'I have a 3-word code',
    wordsHint:
      'Got words like lampe-tricot-hibou from another device? They bring those games back.',
    namePlaceholder: 'Name (optional)',
    restoring: 'Restoring…',
    restore: 'Restore',
    recoverError: "That code didn't match — check the words and try again.",
    unreachable: "Couldn't reach the server. Try again.",
    logOut: 'Log out',
    logOutConfirm: 'Log out for real?',
    logOutHint:
      'This device goes back to a fresh guest. Log in with the same account any time to get everything back.',
    cancel: 'Cancel',
  },
  fr: {
    login: 'Connexion',
    optional:
      'Facultatif — tu joues déjà comme invité. Te connecter sert juste à garder ton nom, tes stats et tes habillages sur tous tes appareils.',
    linked: 'Lié',
    linkedTo: (what) => `Lié · ${what}`,
    linkedNote: 'Tes parties te suivent — connecte-toi avec le même compte sur tous tes appareils.',
    done: 'Terminé',
    google: 'Continuer avec Google',
    googleHint: 'Un seul geste avec ton compte Google — pas de mot de passe.',
    emailHint:
      "On t'envoie un code à 6 chiffres par courriel — tape-le ici. C'est tout, pas de mot de passe.",
    emailPlaceholder: 'toi@exemple.com',
    sendCode: 'Envoie-moi un code',
    sending: 'Envoi…',
    rate: 'Trop de codes — réessaie dans un moment.',
    sendError: "Le code n'est pas parti — réessaie.",
    codeSent: (email) => `Code envoyé à ${email} — regarde ta boîte.`,
    codePlaceholder: 'Code à 6 chiffres',
    confirm: 'Confirmer',
    checking: 'Vérification…',
    wrong: 'Mauvais code — vérifie les chiffres.',
    expired: 'Code expiré — demande-en un nouveau.',
    yourWords: 'Ton code de récupération',
    yourWordsHint:
      'Pas besoin de compte — ces trois mots ramènent ton nom et tes parties sur un nouveau téléphone. Note-les ou copie-les en lieu sûr.',
    copy: 'Copier',
    copied: 'Copié',
    haveWords: "J'ai un code à 3 mots",
    wordsHint:
      'Tu as trois mots comme lampe-tricot-hibou notés sur un autre appareil? Entre-les pour récupérer ces parties-là.',
    namePlaceholder: 'Nom (facultatif)',
    restoring: 'Restauration…',
    restore: 'Restaurer',
    recoverError: 'Ce code ne correspond pas — vérifie les mots et réessaie.',
    unreachable: 'Impossible de joindre le serveur. Réessaie.',
    logOut: 'Se déconnecter',
    logOutConfirm: 'Se déconnecter pour vrai?',
    logOutHint:
      'Cet appareil redevient un invité. Reconnecte-toi avec le même compte quand tu veux pour tout retrouver.',
    cancel: 'Annuler',
  },
};

const INPUT_CLS =
  'min-w-0 flex-1 rounded-(--radius-ap-control) border-2 border-(--color-ap-ink) bg-(--color-ap-ground) px-3 py-2 text-center font-arcade-ui text-(--color-ap-text) placeholder:text-(--color-ap-muted) focus:bg-(--color-ap-panel-hover)';

/** A method block: bold label row + a muted one-line hint under it. */
function Hint({ children }: { readonly children: string }) {
  return <p className="text-[0.75em] leading-snug text-(--color-ap-muted)">{children}</p>;
}

/**
 * The one dedicated login surface: every way in (Google, emailed code, 3-word
 * restore) side by side, each with a plain-words hint. Guest-first — the sheet
 * opens only from the quiet "Log in" trigger and leads with "optional", so a
 * first-timer who never taps it is never asked for anything.
 */
export function LoginSheet({ onClose }: { readonly onClose: () => void }) {
  const t = T[useLang()];
  useScrollLock();
  // This sheet had no Escape: the only ways out were the backdrop and the
  // button. The stack gives it the same escape, trap and focus-return as the
  // rest — the trigger's own refocus below still works, it just isn't the
  // only thing holding the contract up any more.
  const panel = useRef<HTMLDivElement>(null);
  useDismissLayer(panel, onClose, { trap: true });
  const [methods, setMethods] = useState<{ email: boolean; google: boolean } | null>(null);
  // Email-code flow: entering the address, then entering the received digits.
  const [emailStage, setEmailStage] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  // 3-word restore, folded until asked for — it's the rare path.
  const [wordsOpen, setWordsOpen] = useState(false);
  const [words, setWords] = useState('');
  const [wordsName, setWordsName] = useState('');
  const [wordsBusy, setWordsBusy] = useState(false);
  const [wordsError, setWordsError] = useState<string | null>(null);
  // A guest's own 3-word code — the thing the restore field on another device
  // will ask for. Shown here because this sheet is the one "keep my games"
  // surface a guest ever opens.
  const [myCode, setMyCode] = useState(getRecoveryCode);
  const [copied, setCopied] = useState(false);
  // Logging out is two-step: the quiet link arms it, the loud button does it.
  const [confirmOut, setConfirmOut] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const links = getLinks();

  const doLogOut = async () => {
    setLeaving(true);
    await leaveAccount();
    // Full reload so every cached identity (socket, stats, cosmetics) is rebuilt
    // from a clean slate, back on the home screen as a fresh guest.
    location.href = location.pathname + location.search;
  };

  useEffect(() => {
    void fetchAuthMethods().then(setMethods);
  }, []);

  useEffect(() => {
    // Mint if this browser somehow has no identity yet, so the words exist.
    if (isLinked() || myCode !== null) return;
    void getGuestToken(playerName()).then(() => setMyCode(getRecoveryCode()));
  }, [myCode]);

  const copyCode = () => {
    if (myCode === null) return;
    void navigator.clipboard
      .writeText(myCode)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {
        // Clipboard API unavailable/denied — the words are still on screen.
      });
  };

  const sendCode = async (e: FormEvent) => {
    e.preventDefault();
    if (emailBusy || email.trim() === '') return;
    setEmailBusy(true);
    setEmailError(null);
    const result = await startEmailLogin(email.trim());
    setEmailBusy(false);
    if (result === 'sent') setEmailStage('code');
    else setEmailError(result === 'rate' ? t.rate : t.sendError);
  };

  const confirmCode = async (e: FormEvent) => {
    e.preventDefault();
    if (emailBusy || code.trim().length !== 6) return;
    setEmailBusy(true);
    setEmailError(null);
    const result = await verifyEmailLogin(email.trim(), code.trim());
    // A success stays busy until the reload, so a second tap does nothing.
    if (typeof result === 'string') setEmailBusy(false);
    if (result === 'wrong') setEmailError(t.wrong);
    else if (result === 'error') setEmailError(t.unreachable);
    else if (result === 'expired') {
      setEmailError(t.expired);
      setEmailStage('email');
      setCode('');
    } else {
      setPlayerName(result.name);
      await movePushToSession();
      location.reload();
    }
  };

  const submitRestore = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = words.trim().toLowerCase();
    if (trimmed === '' || wordsBusy) return;
    setWordsBusy(true);
    setWordsError(null);
    const name = wordsName.trim();
    void recoverIdentity(trimmed, name === '' ? undefined : name).then(async (result) => {
      if (result === 'mismatch' || result === 'error') {
        setWordsBusy(false);
        setWordsError(result === 'mismatch' ? t.recoverError : t.unreachable);
        return;
      }
      // Still busy until the reload, so a second tap does nothing.
      setPlayerName(result.name);
      await movePushToSession();
      location.reload();
    });
  };

  // Portaled to <body>: the home screen's animated chrome bar is a stacking
  // context, so an inline fixed overlay would slip under the hero fan.
  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-3 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={t.login}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-sm flex-col gap-4 overflow-y-auto overscroll-contain rounded-(--radius-ap-panel) border-2 border-(--color-ap-ink) bg-(--color-ap-panel) p-5 font-arcade-ui text-(--color-ap-text) shadow-(--shadow-ap-lg)"
      >
        <div aria-hidden className="mx-auto h-1.5 w-11 rounded-full bg-(--color-ap-ink)/40" />

        <div className="text-center">
          <h2 className="font-arcade-display text-[1.7em] leading-none text-(--color-ap-gold)">
            {t.login}
          </h2>
          <p className="mt-2 text-[0.8em] leading-snug text-(--color-ap-muted)">
            {isLinked() ? t.linkedNote : t.optional}
          </p>
        </div>

        {isLinked() ? (
          <div className="flex flex-col gap-2">
            <p className="text-center font-arcade-ui text-[0.9em] text-(--color-ap-ok)">
              ✓ {t.linkedTo(links.email ?? 'Google')}
            </p>
            {/* The way out. Two taps, never one — a stray tap here would drop
                the account off this device until the player logs back in. */}
            <div className="flex flex-col gap-1.5 border-t-2 border-(--color-ap-ink)/30 pt-3">
              {confirmOut ? (
                <>
                  <Hint>{t.logOutHint}</Hint>
                  <div className="flex gap-[0.5em]">
                    <Cta
                      type="button"
                      variant="secondary"
                      onClick={() => setConfirmOut(false)}
                      disabled={leaving}
                      className="flex-1"
                    >
                      {t.cancel}
                    </Cta>
                    <Cta
                      type="button"
                      onClick={() => void doLogOut()}
                      disabled={leaving}
                      className="flex-1"
                    >
                      {t.logOutConfirm}
                    </Cta>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmOut(true)}
                  className="cursor-pointer text-[0.8em] text-(--color-ap-muted) hover:text-(--color-ap-danger-text) hover:underline"
                >
                  {t.logOut}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {methods?.google === true && (
              <div className="flex flex-col gap-1.5">
                <a href={googleLoginUrl()} className="w-full">
                  <Cta type="button" variant="secondary" className="w-full">
                    {t.google}
                  </Cta>
                </a>
                <Hint>{t.googleHint}</Hint>
              </div>
            )}

            {methods?.email === true && (
              <div className="flex flex-col gap-1.5">
                {emailStage === 'email' ? (
                  <form onSubmit={sendCode} className="flex w-full flex-col gap-[0.5em]">
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.emailPlaceholder}
                      autoComplete="email"
                      className={INPUT_CLS}
                    />
                    <Cta type="submit" disabled={emailBusy} className="w-full">
                      {emailBusy ? t.sending : t.sendCode}
                    </Cta>
                  </form>
                ) : (
                  <form onSubmit={confirmCode} className="flex w-full flex-col gap-[0.5em]">
                    <p className="text-[0.75em] text-(--color-ap-muted)">
                      {t.codeSent(email.trim())}
                    </p>
                    <input
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder={t.codePlaceholder}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      className={`${INPUT_CLS} font-arcade-display tracking-[0.3em]`}
                    />
                    <Cta type="submit" disabled={emailBusy || code.length !== 6} className="w-full">
                      {emailBusy ? t.checking : t.confirm}
                    </Cta>
                  </form>
                )}
                {emailStage === 'email' && <Hint>{t.emailHint}</Hint>}
                {emailError !== null && (
                  <p role="alert" className="text-[0.75em] text-(--color-ap-danger-text)">
                    {emailError}
                  </p>
                )}
              </div>
            )}

            {/* The guest's own 3-word code — the only place it is ever shown,
                so a guest can keep their games without linking anything. */}
            {myCode !== null && (
              <div className="flex flex-col items-center gap-1.5 border-t-2 border-(--color-ap-ink)/30 pt-3">
                <p className="font-arcade-display text-[0.8em] uppercase tracking-wide text-(--color-ap-text)">
                  {t.yourWords}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-[0.5em]">
                  {myCode
                    .split('-')
                    .filter((w) => w !== '')
                    .map((w, i) => (
                      <WordPlate key={i}>{w}</WordPlate>
                    ))}
                  {/* Raw code for screen readers + e2e; the plates are
                      decorative (CSS-uppercased, unsafe to innerText-read). */}
                  <span data-testid="recovery-code" className="sr-only">
                    {myCode}
                  </span>
                </div>
                <Hint>{t.yourWordsHint}</Hint>
                <Cta type="button" variant="secondary" onClick={copyCode}>
                  {copied ? t.copied : t.copy}
                </Cta>
              </div>
            )}

            {/* 3-word restore — always available (works without any server
                secret), folded because most players will never need it. */}
            <div className="flex flex-col gap-1.5 border-t-2 border-(--color-ap-ink)/30 pt-3">
              <button
                type="button"
                onClick={() => setWordsOpen((s) => !s)}
                className="cursor-pointer text-[0.8em] text-(--color-ap-muted) hover:text-(--color-ap-text) hover:underline"
              >
                {t.haveWords}
              </button>
              <Hint>{t.wordsHint}</Hint>
              {wordsOpen && (
                <form onSubmit={submitRestore} className="flex w-full flex-col gap-[0.5em]">
                  <input
                    value={words}
                    onChange={(e) => setWords(e.target.value)}
                    placeholder="lampe-tricot-hibou"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className={INPUT_CLS}
                  />
                  <input
                    value={wordsName}
                    onChange={(e) => setWordsName(e.target.value)}
                    placeholder={t.namePlaceholder}
                    maxLength={20}
                    className={INPUT_CLS}
                  />
                  {wordsError !== null && (
                    <p role="alert" className="text-[0.75em] text-(--color-ap-danger-text)">
                      {wordsError}
                    </p>
                  )}
                  <Cta type="submit" disabled={wordsBusy}>
                    {wordsBusy ? t.restoring : t.restore}
                  </Cta>
                </form>
              )}
            </div>
          </>
        )}

        <Cta type="button" variant="secondary" onClick={onClose} className="w-full">
          {t.done}
        </Cta>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The quiet trigger for the login sheet — lives in the home screen's chrome
 * bar so first-timers can ignore it entirely. Once linked it turns into a
 * green check + what's linked (still tappable to see the linked state).
 */
export function LoginButton({ defaultOpen = false }: { readonly defaultOpen?: boolean }) {
  const t = T[useLang()];
  const [open, setOpen] = useState(defaultOpen);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const links = getLinks();
  const linked = isLinked();
  const label = linked ? `✓ ${t.linked}` : t.login;
  return (
    <>
      {/* Linked state keeps the chip SHORT — "✓ Linked" only. The full
          email lives inside the sheet; printing it here blew the phone
          chrome bar 35px past both edges. Truncate is the backstop for
          any future long label.
          Below `sm` the chip is icon-only (same square as its chrome-bar
          neighbours): six icons + a text chip left flex squeezing the label
          to "C…" at 390px. aria-label pins the accessible name to the label
          at every width (e2e clicks 'Log in'), and the linked state stays
          visible on the icon as the ok colour + a check. */}
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        title={linked ? t.linkedTo(links.email ?? 'Google') : t.login}
        onClick={() => setOpen(true)}
        className={`${ICON_BTN_LABELED} max-w-[9rem] bg-(--color-ap-panel) hover:bg-(--color-ap-panel-hover) ${
          linked ? 'text-(--color-ap-ok)' : 'text-(--color-ap-text)'
        }`}
      >
        <IconUser linked={linked} />
        <span className="hidden min-w-0 truncate font-arcade-display text-[0.65em] uppercase tracking-wide sm:inline">
          {label}
        </span>
      </button>
      {open && (
        <LoginSheet
          onClose={() => {
            setOpen(false);
            triggerRef.current?.focus();
          }}
        />
      )}
    </>
  );
}
