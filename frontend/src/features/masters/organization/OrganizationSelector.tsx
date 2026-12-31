import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { api } from '../../../api/client';
import {
  BusinessPartyType,
  OrganizationAddressRecord,
  PARTY_TYPE_MAP,
} from './organization.types';

interface Props {
  label: string;
  placeholder?: string;
  valueId: string;
  selectedLabel?: string;
  filterTypes?: BusinessPartyType[];
  disabled?: boolean;
  onSelect: (org: OrganizationAddressRecord | null) => void;
}

export function OrganizationSelector({
  label,
  placeholder = 'Search registered organization by name, PAN, GST...',
  valueId,
  selectedLabel,
  filterTypes,
  disabled,
  onSelect,
}: Props) {
  const inputId = useId();
  const listId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<OrganizationAddressRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const filterKey = (filterTypes || []).join(',');

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      const singleType = filterTypes && filterTypes.length === 1 ? filterTypes[0] : undefined;
      api
        .get('/v1/organizations', {
          params: {
            status: 'ACTIVE',
            q: query.trim() || undefined,
            organizationType: singleType,
            pageSize: 50,
          },
        })
        .then((res) => {
          if (!active) return;
          const raw: OrganizationAddressRecord[] = res.data?.data || [];
          const filtered =
            filterTypes && filterTypes.length > 1
              ? raw.filter((o) => filterTypes.includes(o.organizationType))
              : raw;
          setOptions(filtered);
          setHighlightIdx(0);
        })
        .catch(() => {
          if (active) setOptions([]);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 150);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, query, filterKey]);

  const matchedOption = options.find((o) => o.id === valueId);
  const displayValue = open ? query : matchedOption?.organizationName || selectedLabel || '';

  return (
    <div ref={containerRef} className="relative">
      <label htmlFor={inputId} className="block text-xs font-semibold text-slate-700 mb-1">
        {label}
      </label>
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" aria-hidden="true" />
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          disabled={disabled}
          value={displayValue}
          placeholder={placeholder}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onChange={(e) => {
            setOpen(true);
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
              setOpen(true);
              return;
            }
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setHighlightIdx((i) => Math.min(Math.max(0, options.length - 1), i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHighlightIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter' && open && options[highlightIdx]) {
              e.preventDefault();
              onSelect(options[highlightIdx]);
              setOpen(false);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          className="w-full min-h-[42px] pl-8 pr-14 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 disabled:bg-slate-50"
        />

        <div className="absolute right-1.5 flex items-center gap-0.5">
          {valueId && !disabled && (
            <button
              type="button"
              aria-label={`Clear ${label}`}
              onClick={() => {
                onSelect(null);
                setQuery('');
                setOpen(false);
              }}
              className="p-1 rounded hover:bg-slate-100 text-slate-500"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            aria-label={`Toggle ${label} options`}
            onClick={() => setOpen((v) => !v)}
            className="p-1 rounded hover:bg-slate-100 text-slate-500"
          >
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-40 mt-1 w-full max-h-60 overflow-y-auto rounded-lg border border-[#DCE3EB] bg-white shadow-lg divide-y divide-slate-100 text-xs"
        >
          {loading ? (
            <li className="px-3 py-3 text-slate-500">Searching organizations...</li>
          ) : options.length === 0 ? (
            <li className="px-3 py-3 text-slate-500">No active matching organizations found.</li>
          ) : (
            options.map((org, idx) => (
              <li
                key={org.id}
                role="option"
                aria-selected={org.id === valueId}
                onMouseEnter={() => setHighlightIdx(idx)}
                onClick={() => {
                  onSelect(org);
                  setOpen(false);
                }}
                className={`px-3 py-2 cursor-pointer ${
                  idx === highlightIdx ? 'bg-amber-50' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#173451]">{org.organizationName}</span>
                  <span className="text-[10px] font-semibold text-slate-600">
                    {PARTY_TYPE_MAP.get(org.organizationType)?.label}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                  {org.panNumber} {org.gstNumber ? `• ${org.gstNumber}` : ''} • {org.city}, {org.stateCode}
                </div>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
