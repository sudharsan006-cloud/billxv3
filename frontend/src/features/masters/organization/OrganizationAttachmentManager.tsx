import React, { useRef, useState } from 'react';
import { Download, Paperclip, Trash2, Upload } from 'lucide-react';
import { api } from '../../../api/client';
import {
  OrganizationAttachment,
  formatFileSize,
} from './organization.types';

export interface PendingOrganizationFile {
  tempId: string;
  file: File;
  documentLabel: string;
}

const ALLOWED_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.docx'];
const MAX_FILES = 10;
const MAX_BYTES = 10 * 1024 * 1024;

interface Props {
  organizationId?: string | null;
  attachments: OrganizationAttachment[];
  pendingFiles: PendingOrganizationFile[];
  onAddPendingFiles: (items: PendingOrganizationFile[]) => void;
  onRemovePendingFile: (tempId: string) => void;
  onUploaded?: () => Promise<void> | void;
  onDeleted?: () => Promise<void> | void;
  readOnly: boolean;
  canWriteAttachments: boolean;
  canDownload: boolean;
}

export function OrganizationAttachmentManager({
  organizationId,
  attachments,
  pendingFiles,
  onAddPendingFiles,
  onRemovePendingFile,
  onUploaded,
  onDeleted,
  readOnly,
  canWriteAttachments,
  canDownload,
}: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const labelInputRef = useRef<HTMLInputElement | null>(null);
  const [documentLabel, setDocumentLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const totalCount = attachments.length + pendingFiles.length;

  const validateFiles = (files: File[]): string | null => {
    if (totalCount + files.length > MAX_FILES) {
      return `Maximum ${MAX_FILES} compliance documents allowed per organization.`;
    }
    for (const f of files) {
      const lower = f.name.toLowerCase();
      if (!ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
        return `Unsupported file "${f.name}". Allowed: PDF, PNG, JPG/JPEG, DOCX.`;
      }
      if (f.size <= 0 || f.size > MAX_BYTES) {
        return `File "${f.name}" exceeds 10 MB limit or is empty.`;
      }
    }
    return null;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;

    setError('');
    const validationErr = validateFiles(picked);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    const trimmedLabel = documentLabel.trim();
    if (!trimmedLabel) {
      setError('Enter a Document Label describing what this file is about before attaching.');
      labelInputRef.current?.focus();
      return;
    }

    if (!organizationId) {
      const queued: PendingOrganizationFile[] = picked.map((file, idx) => ({
        tempId: `${Date.now()}-${idx}-${file.name}`,
        file,
        documentLabel: trimmedLabel,
      }));
      onAddPendingFiles(queued);
      setDocumentLabel('');
      return;
    }

    setBusy(true);
    try {
      const formData = new FormData();
      picked.forEach((f) => {
        formData.append('attachments', f);
        formData.append('documentLabels', trimmedLabel);
      });
      await api.post(`/v1/organizations/${organizationId}/attachments`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setDocumentLabel('');
      await onUploaded?.();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Document upload failed.';
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async (att: OrganizationAttachment) => {
    if (!organizationId) return;
    setError('');
    try {
      const res = await api.get(
        `/v1/organizations/${organizationId}/attachments/${att.id}/download`,
        { responseType: 'blob' }
      );
      const blob = new Blob([res.data], { type: att.mimeType || 'application/octet-stream' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = att.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Unable to download document.';
      setError(msg);
    }
  };

  const handleDeleteExisting = async (attId: string) => {
    if (!organizationId) return;
    setError('');
    setBusy(true);
    try {
      await api.delete(`/v1/organizations/${organizationId}/attachments/${attId}`);
      await onDeleted?.();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to remove attachment.';
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border-2 border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-4 space-y-3">
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#173451]">
          <Paperclip className="w-4 h-4 text-[#F4A000]" aria-hidden="true" />
          <span>Document Attachments (Multiple Files Supported — PDF, PNG, JPG, DOCX • Max 10 MB each)</span>
        </div>

        {!readOnly && canWriteAttachments && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-8">
              <label
                htmlFor="org-doc-label"
                className="block text-xs font-bold text-[#1E293B] mb-1"
              >
                Document Label (What This File Is About){' '}
                <span className="text-red-600">*</span>
              </label>
              <input
                ref={labelInputRef}
                id="org-doc-label"
                type="text"
                maxLength={150}
                value={documentLabel}
                onChange={(e) => {
                  setDocumentLabel(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Type what this document is about..."
                className="w-full min-h-[42px] px-3 py-2 rounded-md border border-[#DCE3EB] bg-white text-xs text-[#1E293B] placeholder:text-slate-400"
              />
            </div>

            <div className="md:col-span-4">
              <span className="block text-xs font-bold text-[#1E293B] mb-1">
                Upload File
              </span>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.docx"
                onChange={handleFileChange}
                className="hidden"
                aria-label="Upload compliance documents"
              />
              <button
                type="button"
                disabled={busy || totalCount >= MAX_FILES}
                onClick={() => {
                  if (!documentLabel.trim()) {
                    setError(
                      'Enter a Document Label describing what this file is about before attaching.'
                    );
                    labelInputRef.current?.focus();
                    return;
                  }
                  setError('');
                  inputRef.current?.click();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-md border border-[#DCE3EB] bg-white hover:bg-slate-100 text-xs font-bold text-[#173451] disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{busy ? 'Uploading...' : '+ Attach Document'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="px-3 py-2 rounded border border-red-200 bg-red-50 text-xs font-medium text-red-800">
          {error}
        </div>
      )}

      {attachments.length === 0 && pendingFiles.length === 0 ? (
        <div className="py-5 text-center text-xs text-[#64748B] bg-white rounded border border-[#DCE3EB]">
          No compliance documents attached yet ({totalCount}/{MAX_FILES} uploaded).
        </div>
      ) : (
        <div className="overflow-x-auto bg-white rounded border border-[#DCE3EB]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F1F4F8] border-b border-[#DCE3EB] text-[#64748B] font-bold uppercase tracking-wide">
                <th className="py-2.5 px-3">DOCUMENT LABEL</th>
                <th className="py-2.5 px-3">FILE NAME</th>
                <th className="py-2.5 px-3">SIZE</th>
                <th className="py-2.5 px-3 text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE3EB]">
              {attachments.map((att) => (
                <tr key={att.id}>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-[#1E293B]">
                      {att.documentLabel || 'Uploaded Document'}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[#1E293B]">{att.fileName}</td>
                  <td className="py-2.5 px-3 text-[#64748B]">{formatFileSize(att.fileSizeBytes)}</td>
                  <td className="py-2.5 px-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {canDownload && (
                        <button
                          type="button"
                          onClick={() => handleDownload(att)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DCE3EB] bg-white hover:bg-slate-50 font-semibold text-[#1E293B]"
                        >
                          <Download className="w-3 h-3" aria-hidden="true" />
                          <span>Download</span>
                        </button>
                      )}
                      {!readOnly && canWriteAttachments && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteExisting(att.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 font-semibold text-red-700"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {pendingFiles.map((p) => (
                <tr key={p.tempId} className="bg-amber-50/40">
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-[#1E293B]">
                      {p.documentLabel || 'Queued Document'}{' '}
                      <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px]">
                        Queued
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[#1E293B]">{p.file.name}</td>
                  <td className="py-2.5 px-3 text-[#64748B]">{formatFileSize(p.file.size)}</td>
                  <td className="py-2.5 px-3 text-right">
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => onRemovePendingFile(p.tempId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 font-semibold text-red-700"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
