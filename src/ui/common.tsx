import { useEffect, useState, type ReactNode } from 'react';

export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-neutral-600 dark:text-neutral-300">{label}</span>
      {children}
      {hint && <span className="text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

const inputCls =
  'w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-base text-neutral-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:opacity-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100';

/**
 * 数値入力。value が undefined のときは空欄（placeholder 表示）。
 * 入力途中の文字列を保持し、確定可能な値のみ onChange する。
 */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  placeholder,
  allowEmpty = false,
  disabled,
  className,
  ariaLabel,
}: {
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  allowEmpty?: boolean;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(round(value)));
  useEffect(() => {
    const cur = text.trim() === '' ? undefined : Number(text);
    if (cur !== value && !(cur !== undefined && value !== undefined && Math.abs(cur - value) < 1e-9)) {
      setText(value === undefined ? '' : String(round(value)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      type="number"
      inputMode="decimal"
      className={`${inputCls} ${className ?? ''}`}
      value={text}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === '') {
          if (allowEmpty) onChange(undefined);
          return;
        }
        let n = Number(t);
        if (!Number.isFinite(n)) return;
        if (min !== undefined && n < min) return;
        if (max !== undefined && n > max) n = max;
        onChange(n);
      }}
      onBlur={() => {
        if (text.trim() === '' && !allowEmpty) setText(value === undefined ? '' : String(round(value)));
      }}
    />
  );
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputCls} ${props.className ?? ''}`} />;
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  ariaLabel?: string;
}) {
  return (
    <select className={inputCls} value={value} aria-label={ariaLabel} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
      <input
        type="checkbox"
        className="h-5 w-5 accent-indigo-600"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

export function Slider({
  value,
  onChange,
  min,
  max,
  step,
  ariaLabel,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  ariaLabel?: string;
}) {
  return (
    <input
      type="range"
      className="w-full accent-indigo-600"
      value={value}
      min={min}
      max={max}
      step={step}
      aria-label={ariaLabel}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

export function Button({
  children,
  onClick,
  variant = 'default',
  className,
  disabled,
  title,
  type = 'button',
  ...rest
}: {
  children: ReactNode;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  className?: string;
  disabled?: boolean;
  title?: string;
  type?: 'button' | 'submit';
} & Record<`data-${string}` | `aria-${string}`, string | boolean | undefined>) {
  const v = {
    default:
      'border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100 dark:hover:bg-neutral-700',
    primary: 'bg-indigo-600 text-white hover:bg-indigo-500',
    danger: 'border border-red-300 bg-white text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-neutral-800 dark:text-red-300',
    ghost: 'text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-700',
  }[variant];
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex min-h-[40px] items-center justify-center gap-1 rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${v} ${className ?? ''}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-700 dark:bg-neutral-900">
      <h3 className="mb-2 text-sm font-bold text-neutral-800 dark:text-neutral-100">{title}</h3>
      {children}
    </section>
  );
}
