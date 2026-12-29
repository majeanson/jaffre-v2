import { ShellNote } from './ShellNote.js';

/** A read that failed, with its way back — same look as the Deal Board's and
 * Awards' own. */
export function LoadFailed({
  message,
  retryLabel,
  onRetry,
  testId,
}: {
  readonly message: string;
  readonly retryLabel: string;
  readonly onRetry: () => void;
  readonly testId: string;
}) {
  return (
    <ShellNote className="flex flex-col items-center gap-2">
      <p data-testid={testId}>{message}</p>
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
