import { Icon } from './Icon';

/** Something went wrong, with a way to try again. */
export function Notice({ children, onRetry }: { children: string; onRetry?: () => void }) {
  return (
    <div className="notice" role="alert">
      <Icon name="i-alert" />
      <p>{children}</p>
      {onRetry && <button type="button" className="btn btn--secondary btn--sm" onClick={onRetry}>Try again</button>}
    </div>
  );
}
