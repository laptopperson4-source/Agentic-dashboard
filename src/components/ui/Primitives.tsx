import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Copy, Terminal, X } from 'lucide-react';

type IconType = React.ComponentType<{ className?: string }>;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}) => {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium rounded-lg border transition-[background-color,border-color,color,box-shadow] duration-150 whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer';
  const sizing = size === 'sm' ? 'px-3.5 py-2 text-xs' : 'px-5 py-2.5 text-sm';
  const variants = {
    primary:
      'bg-accent border-accent text-white hover:bg-accent-pressed hover:border-accent-pressed',
    secondary:
      'bg-transparent border-border-strong text-ink-primary hover:bg-panel-hover hover:border-[#4A4A4A]',
    ghost: 'bg-transparent border-transparent text-ink-secondary hover:text-ink-primary hover:bg-panel-hover',
    danger: 'bg-[#2A1417] border-[#59242B] text-[#FCA5A5] hover:bg-[#3A1A1E] hover:text-white',
  };
  return <button type={type} className={`${base} ${sizing} ${variants[variant]} ${className}`} {...props} />;
};

export const Panel: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div className={`bg-panel border border-border-subtle rounded-2xl ${className}`}>{children}</div>
);

/** Titled card. Header sits on the same surface as the content, no divider. */
export const Card: React.FC<{
  title?: string;
  description?: string;
  icon?: IconType;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Remove body padding (for lists and tables that run edge to edge). */
  flush?: boolean;
  ariaLabel?: string;
}> = ({ title, description, icon: Icon, action, children, className = '', bodyClassName = '', flush = false, ariaLabel }) => (
  <section
    aria-label={ariaLabel ?? title}
    className={`bg-panel border border-border-subtle rounded-2xl min-w-0 ${className}`}
  >
    {(title || action) && (
      <header className="flex items-start justify-between gap-4 px-6 pt-6 pb-5">
        <div className="min-w-0">
          {title && (
            <h2 className="text-lg font-semibold text-ink-primary tracking-tight flex items-center gap-2.5">
              {Icon && <Icon className="w-[18px] h-[18px] text-ink-muted shrink-0" />}
              <span className="truncate">{title}</span>
            </h2>
          )}
          {description && <p className="text-sm text-ink-muted mt-1">{description}</p>}
        </div>
        {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
      </header>
    )}
    <div className={flush ? bodyClassName : `px-6 pb-6 ${title || action ? '' : 'pt-6'} ${bodyClassName}`}>{children}</div>
  </section>
);

export const SectionHeading: React.FC<{
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-4">
    <div className="min-w-0">
      <h2 className="text-4xl font-semibold text-ink-primary tracking-tight">{title}</h2>
      {description && <p className="text-base text-ink-secondary mt-3 max-w-2xl leading-relaxed">{description}</p>}
    </div>
    {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
  </div>
);

export const MetricTile: React.FC<{
  label: string;
  value: string | number;
  subtext?: string;
  tone?: 'default' | 'accent' | 'positive' | 'warning' | 'danger';
  icon?: IconType;
  className?: string;
}> = ({ label, value, subtext, tone = 'default', icon: Icon, className = '' }) => {
  const toneClass = {
    default: 'text-ink-primary',
    accent: 'text-accent-hover',
    positive: 'text-[#4ADE80]',
    warning: 'text-[#FBBF24]',
    danger: 'text-[#F87171]',
  }[tone];
  const isLongText = typeof value === 'string' && value.length > 7;
  return (
    <div className={`p-6 bg-panel border border-border-subtle rounded-2xl min-w-0 flex flex-col justify-between gap-6 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-ink-secondary">{label}</div>
        {Icon && <Icon className="w-4 h-4 text-ink-muted shrink-0" />}
      </div>
      <div>
        <div
          className={`font-medium font-mono tabular-nums tracking-tighter truncate ${
            isLongText ? 'text-4xl' : 'text-5xl'
          } ${toneClass}`}
          title={String(value)}
        >
          {value}
        </div>
        {subtext && <div className="mt-2 text-sm text-ink-muted truncate">{subtext}</div>}
      </div>
    </div>
  );
};

export type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'violet';

const TONE_MAP: Record<Tone, string> = {
  neutral: 'text-ink-secondary',
  blue: 'text-[#60A5FA]',
  green: 'text-[#4ADE80]',
  amber: 'text-[#FBBF24]',
  red: 'text-[#F87171]',
  violet: 'text-[#C4B5FD]',
};

// Plain coloured text. No dot, no pill: the word carries the status.
export const StatusLabel: React.FC<{ label: string; tone?: Tone; className?: string }> = ({
  label,
  tone = 'neutral',
  className = '',
}) => <span className={`text-xs font-medium whitespace-nowrap ${TONE_MAP[tone]} ${className}`}>{label}</span>;

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: IconType;
  /** Drop the outer frame when the empty state already sits inside a card. */
  bare?: boolean;
}> = ({ title, description, action, icon: Icon, bare = false }) => (
  <div
    className={`flex flex-col items-center justify-center text-center px-6 ${
      bare ? 'py-8' : 'py-14 bg-panel border border-dashed border-border-strong rounded-2xl'
    }`}
  >
    {Icon && (
      <span className="w-11 h-11 rounded-xl bg-canvas border border-border-subtle flex items-center justify-center mb-4">
        <Icon className="w-5 h-5 text-ink-muted" />
      </span>
    )}
    <h3 className="text-sm font-semibold text-ink-primary">{title}</h3>
    <p className="text-[13px] text-ink-secondary mt-1.5 max-w-md leading-relaxed">{description}</p>
    {action && <div className="mt-5 flex items-center gap-2">{action}</div>}
  </div>
);

export const Field: React.FC<{
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
}> = ({ label, htmlFor, hint, error, children }) => (
  <div className="space-y-1.5">
    <label htmlFor={htmlFor} className="block text-[13px] font-medium text-ink-secondary">
      {label}
    </label>
    {children}
    {hint && !error && <p className="text-[11px] text-ink-muted">{hint}</p>}
    {error && <p className="text-[11px] text-[#F87171]">{error}</p>}
  </div>
);

export const inputClass =
  'w-full px-3.5 py-2.5 text-sm bg-canvas border border-border-strong rounded-lg text-ink-primary placeholder:text-ink-muted hover:border-[#444] focus:border-accent focus:ring-4 focus:ring-accent/15 focus:outline-none transition-[border-color,box-shadow] duration-150';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  id?: string;
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SelectOption<T>>;
  placeholder?: string;
  ariaLabel?: string;
  size?: 'xs' | 'sm' | 'md';
  disabled?: boolean;
  className?: string;
  menuMinWidth?: number;
}

export function Select<T extends string = string>({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select...',
  ariaLabel,
  size = 'md',
  disabled = false,
  className = '',
  menuMinWidth,
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    openUp: boolean;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 4;
    const spaceBelow = window.innerHeight - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    const preferredHeight = Math.min(260, Math.max(44, options.length * 36 + 8));
    const openUp = spaceBelow < Math.min(180, preferredHeight) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(96, Math.min(260, openUp ? spaceAbove : spaceBelow));
    const targetWidth = Math.max(rect.width, menuMinWidth ?? 0);
    const maxLeft = Math.max(8, window.innerWidth - targetWidth - 8);
    const left = Math.min(Math.max(8, rect.left), maxLeft);
    const top = openUp ? rect.top - gap : rect.bottom + gap;
    setCoords({ top, left, width: targetWidth, maxHeight, openUp });
  }, [menuMinWidth, options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const initial = selectedIndex >= 0 ? selectedIndex : options.findIndex((o) => !o.disabled);
    setHighlightedIndex(initial);

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleScrollOrResize = (e: Event) => {
      if (e.target && menuRef.current?.contains(e.target as Node)) return;
      updatePosition();
    };
    const handleEscapeCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('keydown', handleEscapeCapture, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('keydown', handleEscapeCapture, true);
    };
  }, [open, options, selectedIndex, updatePosition]);

  useEffect(() => {
    if (open && highlightedIndex >= 0) {
      optionRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' });
    }
  }, [open, highlightedIndex]);

  const moveHighlight = (delta: 1 | -1) => {
    if (options.length === 0) return;
    let next = highlightedIndex;
    for (let i = 0; i < options.length; i += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next]?.disabled) {
        setHighlightedIndex(next);
        break;
      }
    }
  };

  const commitSelection = (option: SelectOption<T>) => {
    if (option.disabled) return;
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        moveHighlight(1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        moveHighlight(-1);
        break;
      case 'Home': {
        e.preventDefault();
        const first = options.findIndex((o) => !o.disabled);
        if (first >= 0) setHighlightedIndex(first);
        break;
      }
      case 'End': {
        e.preventDefault();
        for (let i = options.length - 1; i >= 0; i -= 1) {
          if (!options[i]?.disabled) {
            setHighlightedIndex(i);
            break;
          }
        }
        break;
      }
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (highlightedIndex >= 0 && options[highlightedIndex]) {
          commitSelection(options[highlightedIndex]);
        }
        break;
      case 'Tab':
        setOpen(false);
        break;
      default:
        break;
    }
  };

  const sizeClass =
    size === 'xs'
      ? 'px-2 py-1 text-[11px] gap-1.5'
      : size === 'sm'
        ? 'px-2.5 py-1.5 text-xs gap-2'
        : 'px-3 py-2 text-sm gap-2';

  const listboxId = id ? `${id}-listbox` : undefined;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`w-full inline-flex items-center justify-between bg-canvas border rounded-lg text-left transition-[border-color,box-shadow] duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus:outline-none ${
          open ? 'border-accent ring-4 ring-accent/15' : 'border-border-strong hover:border-[#4A4A4A]'
        } ${sizeClass} ${className}`}
      >
        <span className={`truncate ${selectedOption ? 'text-ink-primary' : 'text-ink-muted'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`shrink-0 text-ink-muted transition-transform duration-150 ${
            size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5'
          } ${open ? 'rotate-180 text-ink-primary' : ''}`}
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: coords.openUp ? undefined : coords.top,
              bottom: coords.openUp ? window.innerHeight - coords.top : undefined,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
              zIndex: 70,
            }}
            className="bg-[#1B1B1B] border border-[#363636] rounded-xl shadow-raised p-1.5 overflow-y-auto focus:outline-none"
          >
            {options.length === 0 ? (
              <div className="px-2.5 py-2 text-xs text-ink-muted">No options</div>
            ) : (
              options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={opt.value}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onMouseEnter={() => !opt.disabled && setHighlightedIndex(idx)}
                    onClick={() => commitSelection(opt)}
                    className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      isHighlighted
                        ? 'bg-[#282828] text-ink-primary'
                        : isSelected
                          ? 'text-ink-primary'
                          : 'text-ink-secondary'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className={`truncate ${size === 'xs' ? 'text-[11px]' : 'text-xs'} ${isSelected ? 'font-medium' : ''}`}>
                        {opt.label}
                      </div>
                      {opt.description && (
                        <div className="text-[11px] text-ink-muted truncate mt-0.5">{opt.description}</div>
                      )}
                    </div>
                    {isSelected && <Check aria-hidden="true" className="w-3.5 h-3.5 shrink-0 text-accent-hover" />}
                  </button>
                );
              })
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

export const CliSnippet: React.FC<{
  command: string;
  label?: string;
  className?: string;
}> = ({ command, label, className = '' }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard unavailable in restricted contexts
    }
  };

  return (
    <div className={`flex items-center justify-between gap-3 px-3.5 py-2.5 bg-canvas border border-border-subtle rounded-lg ${className}`}>
      <div className="flex items-center gap-2 min-w-0">
        <Terminal aria-hidden="true" className="w-3.5 h-3.5 text-ink-muted shrink-0" />
        {label && <span className="text-[11px] text-ink-muted shrink-0">{label}</span>}
        <code className="font-mono text-xs text-ink-primary truncate">{command}</code>
      </div>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={`Copy command: ${command}`}
        className="inline-flex items-center gap-1 text-[11px] text-ink-secondary hover:text-ink-primary transition-colors shrink-0 cursor-pointer"
      >
        {copied ? (
          <>
            <Check aria-hidden="true" className="w-3 h-3 text-[#4ADE80]" />
            <span className="text-[#4ADE80]">Copied</span>
          </>
        ) : (
          <>
            <Copy aria-hidden="true" className="w-3 h-3" />
            <span>Copy</span>
          </>
        )}
      </button>
    </div>
  );
};

export const Toggle: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}> = ({ checked, onChange, label, description, disabled = false }) => (
  <div className="flex items-start justify-between gap-4 py-2.5">
    <div className="min-w-0">
      <div className="text-sm font-medium text-ink-primary">{label}</div>
      {description && <div className="text-xs text-ink-secondary mt-0.5 leading-relaxed">{description}</div>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        checked
          ? 'bg-accent border-accent'
          : 'bg-canvas border-border-strong'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white mt-[2px] transition-transform ${
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  </div>
);

export const Modal: React.FC<{
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
  widthClass?: string;
}> = ({ open, title, description, onClose, children, widthClass = 'max-w-lg' }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={`w-full ${widthClass} bg-surface border border-border-strong rounded-3xl shadow-raised max-h-[90vh] flex flex-col`}>
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-border-subtle">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-ink-primary">{title}</h3>
            {description && <p className="text-xs text-ink-secondary mt-1">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="p-1.5 rounded-md text-ink-muted hover:text-ink-primary hover:bg-panel-hover transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

export const Drawer: React.FC<{
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ open, title, subtitle, onClose, children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-xl bg-surface border-l border-border-strong shadow-raised h-full flex flex-col">
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-border-subtle">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-ink-primary truncate">{title}</h3>
            {subtitle && <p className="text-xs text-ink-secondary mt-0.5 font-mono">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="p-1.5 rounded-md text-ink-muted hover:text-ink-primary hover:bg-panel-hover transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
};
