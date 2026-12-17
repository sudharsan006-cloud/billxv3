import React from 'react';
import { History, X } from 'lucide-react';

interface HistoryModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export function HistoryModal({ open, title, subtitle, onClose, children }: HistoryModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="history-modal-title"
    >
      <div className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <History className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
            <div>
              <h3 id="history-modal-title" className="text-base font-bold text-slate-900">
                {title}
              </h3>
              {subtitle && <p className="text-xs text-slate-600">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto flex-1 space-y-4">{children}</div>
      </div>
    </div>
  );
}
