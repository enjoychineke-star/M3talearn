import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './icon-names';

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & { value: string; onChange: (value: string) => void };

export function Field({ label, icon, error, hint, ...input }: InputProps & { label: string; icon: IconName; error?: string | undefined; hint?: string | undefined }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const secret = input.type === 'password';
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field__control">
        <Icon name={icon} className="ico field__ico" />
        <input
          {...input}
          id={id}
          type={secret && shown ? 'text' : input.type}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-note`}
          onChange={(e) => input.onChange(e.target.value)}
          onKeyUp={secret ? (e) => setCaps(e.getModifierState('CapsLock')) : undefined}
        />
        {secret && (
          <button type="button" className="field__toggle" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onClick={() => setShown(!shown)}>
            <Icon name={shown ? 'i-eye-off' : 'i-eye'} />
          </button>
        )}
      </div>
      <div id={`${id}-note`}>
        {caps && <p className="field__hint">Caps Lock is on.</p>}
        {error ? <p className="field__error">{error}</p> : hint && <p className="field__hint">{hint}</p>}
      </div>
    </div>
  );
}

export function Submit({ busy, disabled = false, children }: { busy: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="submit" className={`btn btn--primary btn--block${busy ? ' is-loading' : ''}`} disabled={busy || disabled} aria-busy={busy}>
      <span className="btn__label">{children}</span>
      <span className="btn__spinner" aria-hidden="true" />
    </button>
  );
}

export function Alert({ children }: { children: string | null }) {
  return children ? <div className="alert alert--error" role="alert">{children}</div> : null;
}

/** "Too many tries" with the wait, or the message as it is. */
export const withWait = (message: string, seconds: number): string =>
  seconds > 0 ? `${message} Try again in ${seconds < 60 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`}.` : message;
