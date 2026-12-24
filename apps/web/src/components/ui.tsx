import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '../api/client';
import { humanize } from '../lib/format';
import { useTitle } from '../lib/useTitle';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  useTitle(title);
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {description ? <p className="muted">{description}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
export function Button({
  variant = 'secondary',
  busy,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={`btn btn-${variant} ${props.className ?? ''}`}
      disabled={props.disabled || busy}
      aria-busy={busy || undefined}
    >
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

const TONES: Record<string, string> = {
  succeeded: 'good',
  healthy: 'good',
  active: 'good',
  enrolled: 'good',
  success: 'good',
  resolved: 'good',
  created: 'good',
  partially_failed: 'warn',
  degraded: 'warn',
  on_leave: 'warn',
  leave_of_absence: 'warn',
  updated: 'info',
  skipped: 'neutral',
  failed: 'bad',
  down: 'bad',
  terminated: 'neutral',
  withdrawn: 'neutral',
  failure: 'bad',
  denied: 'bad',
  open: 'bad',
  running: 'info',
  queued: 'info',
  unknown: 'neutral',
  graduated: 'info',
  dismissed: 'neutral',
  validation: 'warn',
  conflict: 'bad',
  transient: 'info',
};

/** Status pill: colour plus text, so meaning never depends on colour alone. */
export function StatusBadge({ value, label }: { value: string; label?: string }) {
  const tone = TONES[value] ?? 'neutral';
  return (
    <span className={`badge badge-${tone}`}>
      {value === 'running' || value === 'queued' ? (
        <span className="pulse" aria-hidden="true" />
      ) : null}
      {label ?? humanize(value)}
    </span>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="state" role="status">
      <span className="spinner" aria-hidden="true" /> {label}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="state state-error" role="alert">
      <strong>Could not load this data.</strong>
      <span>{errorMessage(error)}</span>
      {onRetry ? <Button onClick={onRetry}>Try again</Button> : null}
    </div>
  );
}

/** Shown above data that is on screen but could not be refreshed. The data itself stays. */
export function RefreshError({
  query,
}: {
  query: { isRefetchError: boolean; error: unknown; refetch: () => unknown };
}) {
  if (!query.isRefetchError) return null;
  return (
    <div className="notice notice-bad" role="alert">
      <span>Could not refresh, showing the last known data. {errorMessage(query.error)}</span>
      <Button onClick={() => void query.refetch()}>Try again</Button>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state state-empty">
      <strong>{title}</strong>
      {children ? <span className="muted">{children}</span> : null}
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  total,
  onPage,
  label = 'results',
}: {
  page: number;
  totalPages: number;
  total: number;
  onPage: (page: number) => void;
  label?: string;
}) {
  return (
    <nav className="pagination" aria-label="Pagination">
      <span className="muted">
        {total.toLocaleString()} {label} · page {page} of {totalPages}
      </span>
      <div>
        <Button onClick={() => onPage(page - 1)} disabled={page <= 1}>
          Previous
        </Button>
        <Button onClick={() => onPage(page + 1)} disabled={page >= totalPages}>
          Next
        </Button>
      </div>
    </nav>
  );
}

/** Modal confirmation built on the native <dialog> element (focus trap and Esc handled by the browser). */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  variant = 'primary',
  busy,
  onConfirm,
  onCancel,
  confirmDisabled,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  variant?: Variant;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  confirmDisabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel(); // the request is on its way, closing would only hide its result
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm();
        }}
      >
        <h2 id={titleId}>{title}</h2>
        <div className="dialog-body">{children}</div>
        <div className="dialog-actions">
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={variant} busy={busy} disabled={confirmDisabled}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RunLink({ id, children }: { id: string; children?: ReactNode }) {
  return (
    <Link to={`/runs/${id}`} className="mono">
      {children ?? id.slice(0, 8)}
    </Link>
  );
}

export function Notice({
  tone,
  children,
  onClose,
}: {
  tone: 'good' | 'bad' | 'info';
  children: ReactNode;
  onClose?: () => void;
}) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>
      <span>{children}</span>
      {onClose ? (
        <button
          type="button"
          className="notice-close"
          onClick={onClose}
          aria-label="Dismiss message"
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  label,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="search"
        maxLength={100}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function Select({
  value,
  onChange,
  label,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  options: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
