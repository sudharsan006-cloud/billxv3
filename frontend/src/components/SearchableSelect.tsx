import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, Plus, Search, X } from 'lucide-react';

export interface SearchableOption<T = unknown> {
  value: string;
  label: string;
  code?: string;
  subtitle?: string;
  keywords?: string;
  meta?: T;
}

interface SearchableSelectProps<T = unknown> {
  id?: string;
  label?: string;
  placeholder?: string;
  noResultsText?: string;
  value: string;
  onChange: (value: string, option?: SearchableOption<T>) => void;
  options: Array<SearchableOption<T>>;
  onSearch?: (query: string) => void;
  loading?: boolean;
  disabled?: boolean;
  required?: boolean;
  allowCreate?: boolean;
  createLabel?: string;
  onCreateNew?: (query: string) => void;
  className?: string;
}

export function SearchableSelect<T = unknown>({
  id,
  label,
  placeholder = 'Search...',
  noResultsText = 'No matching items found',
  value,
  onChange,
  options,
  onSearch,
  loading = false,
  disabled = false,
  required = false,
  allowCreate = false,
  createLabel = 'Create new item',
  onCreateNew,
  className = '',
}: SearchableSelectProps<T>) {
  const autoId = useId();
  const inputId = id || `searchable-${autoId}`;
  const listboxId = `${inputId}-listbox`;
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((o) => o.value === value);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleScroll = (e: Event) => {
      if (!open) return;
      if (containerRef.current && e.target instanceof Node && containerRef.current.contains(e.target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (!onSearchRef.current || !open) return;
    const timer = setTimeout(() => {
      onSearchRef.current?.(query.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [query, open]);

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = onSearch
    ? options
    : options.filter((o) => {
        if (!normalizedQuery) return true;
        return (
          o.label.toLowerCase().includes(normalizedQuery) ||
          (o.code || '').toLowerCase().includes(normalizedQuery) ||
          (o.subtitle || '').toLowerCase().includes(normalizedQuery) ||
          (o.keywords || '').toLowerCase().includes(normalizedQuery)
        );
      });

  useEffect(() => {
    setHighlightIndex(0);
  }, [query, options.length]);

  const selectItem = (opt: SearchableOption<T>) => {
    onChange(opt.value, opt);
    setQuery('');
    setOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange('', undefined);
    setQuery('');
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setHighlightIndex((idx) => (filtered.length > 0 ? Math.min(idx + 1, filtered.length - 1) : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((idx) => Math.max(0, idx - 1));
    } else if (e.key === 'Enter') {
      if (open && filtered[highlightIndex]) {
        e.preventDefault();
        selectItem(filtered[highlightIndex]);
      } else if (!open) {
        setOpen(true);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const selectedText = selectedOption
    ? `${selectedOption.code ? `${selectedOption.code} — ` : ''}${selectedOption.label}`
    : '';
  const displayValue = open ? query : selectedText;
  const activePlaceholder = open && selectedText ? selectedText : placeholder;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={inputId} className="block text-xs font-bold text-slate-700 mb-1">
          {label}
          {required && <span className="text-red-600 ml-0.5">*</span>}
        </label>
      )}
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          disabled={disabled}
          value={displayValue}
          placeholder={activePlaceholder}
          onFocus={() => {
            if (!disabled) {
              setQuery('');
              setOpen(true);
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className={`w-full min-h-[44px] h-[44px] pl-9 ${value && !disabled ? 'pr-16' : 'pr-10'} rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:bg-slate-100 disabled:cursor-not-allowed`}
        />
        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {loading && <Loader2 className="w-4 h-4 animate-spin text-amber-600 mr-0.5" aria-hidden="true" />}
          {value && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear selection"
              className="billx-compact-btn h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => setOpen((o) => !o)}
            aria-label="Toggle options"
            className="billx-compact-btn h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
          >
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {open && !disabled && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-30 mt-1 w-full max-h-64 overflow-y-auto rounded-lg border border-slate-300 bg-white shadow-xl py-1"
        >
          {loading ? (
            <div className="px-3 py-3 text-xs text-slate-500 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-amber-600" aria-hidden="true" />
              <span>Searching...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-3 py-3 text-xs text-slate-500 space-y-2">
              <div>{noResultsText}</div>
              {allowCreate && onCreateNew && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onCreateNew(query.trim());
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-50 border border-amber-300 text-amber-900 font-bold hover:bg-amber-100"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{createLabel}{query.trim() ? `: "${query.trim()}"` : ''}</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {filtered.slice(0, 60).map((opt, idx) => {
                const isSelected = opt.value === value;
                const isActive = idx === highlightIndex;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightIndex(idx)}
                    onClick={() => selectItem(opt)}
                    className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 text-xs transition-colors ${
                      isActive ? 'bg-amber-50 text-slate-900' : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">
                        {opt.code ? <span className="font-mono text-amber-700 mr-1.5">{opt.code}</span> : null}
                        {opt.label}
                      </div>
                      {opt.subtitle && <div className="text-[11px] text-slate-500 truncate mt-0.5">{opt.subtitle}</div>}
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
              {allowCreate && onCreateNew && (
                <div className="border-t border-slate-100 mt-1 pt-1 px-2">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onCreateNew(query.trim());
                    }}
                    className="w-full text-left px-2 py-2 rounded text-xs font-bold text-amber-700 hover:bg-amber-50 flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{createLabel}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
