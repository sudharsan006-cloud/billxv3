import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Camera,
  Mic,
  Square,
  Send,
  Save,
  RotateCcw,
  CheckCircle2,
  CloudRain,
  AlertTriangle,
  Wrench,
  Hammer,
  Pause,
  Play,
  Trash2,
  ZoomIn,
  ZoomOut,
  Download,
  ChevronLeft,
  ChevronRight,
  Search,
  Image as ImageIcon,
  Ruler,
  MapPin,
  FileEdit,
  X,
  RefreshCw,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { queueOfflineMutation } from '../../offline/syncService';
import {
  AuthenticatedAudio,
  AuthenticatedImage,
  downloadAuthenticatedMedia,
} from '../../components/AuthenticatedMedia';
import {
  formatDictationChunk,
  SpeechLanguageOption,
  useSpeechDictation,
} from './useSpeechDictation';
import { useVoiceNoteRecorder } from './useVoiceNoteRecorder';
import {
  PreparedPhotoItem,
  processSitePhoto,
  tryCaptureGpsCoordinates,
  validatePhotoFile,
} from './imageUtils';

interface PhraseItem {
  id: string;
  en: string;
  ta: string;
}

interface BoqRef {
  id: string;
  itemCode: string;
  description: string;
  unit: string;
}

export interface SiteAttachmentRow {
  id: string;
  attachmentType: 'PHOTO' | 'VOICE_NOTE' | 'DOCUMENT';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  caption?: string | null;
  category?: string | null;
  gpsLat?: string | number | null;
  gpsLng?: string | number | null;
  gpsAccuracy?: string | number | null;
  checksumSha256?: string | null;
  boqItemId?: string | null;
  reportId?: string | null;
  capturedAt?: string | null;
  createdAt: string;
  transcript?: string | null;
  boqItem?: { id: string; itemCode: string; description: string; unit?: string } | null;
  createdBy?: { id: string; name: string; role: string } | null;
  report?: {
    id: string;
    reportDate: string;
    weather: string | null;
    status: string;
    summaryEn?: string | null;
    summaryTa?: string | null;
  } | null;
  project?: { id: string; code: string; name: string } | null;
  measurementEvidence?: Array<{
    id: string;
    annotation: string | null;
    measurement: {
      id: string;
      measurementDate: string;
      rfiNumber: string | null;
      quantity: string | number;
      status: string;
      boqItem?: { itemCode: string; unit: string };
    };
  }>;
  _count?: { measurementEvidence: number };
}

interface SiteReportRow {
  id: string;
  reportDate: string;
  weather: string | null;
  summaryEn: string | null;
  summaryTa: string | null;
  predefinedTags?: string[] | null;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED';
  createdAt: string;
  submittedBy?: { id: string; name: string; role: string };
  approvedBy?: { id: string; name: string; role: string };
  workEntries: Array<{
    id: string;
    boqItemId?: string;
    quantityDone: number | string;
    boqItem: { id?: string; itemCode: string; description: string; unit: string };
  }>;
  attachments: SiteAttachmentRow[];
}

const PHOTO_CATEGORIES = [
  'GENERAL',
  'EXCAVATION',
  'FOUNDATION',
  'REINFORCEMENT',
  'CONCRETING',
  'MASONRY',
  'FINISHING',
  'ROADWORK',
  'QUALITY_CHECK',
  'SAFETY',
  'ISSUE_DELAY',
] as const;

const PHRASE_ICONS: Record<string, typeof Hammer> = {
  concrete_done: Hammer,
  excavation_progress: Hammer,
  rain_delay: CloudRain,
  material_shortage: AlertTriangle,
  equipment_issue: Wrench,
  quality_ok: CheckCircle2,
};

function makeClientSyncId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `dsr-${crypto.randomUUID()}`;
  }
  return `dsr-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function SiteReportsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const navigate = useNavigate();

  const draftKey = projectId ? `billx_v3_dsr_draft_${projectId}` : '';

  const [activeTab, setActiveTab] = useState<'capture' | 'gallery'>('capture');
  const [projectInfo, setProjectInfo] = useState<{
    id?: string;
    code?: string;
    name?: string;
    projectType?: string;
  } | null>(null);
  const [projectError, setProjectError] = useState('');
  const [phrases, setPhrases] = useState<PhraseItem[]>([]);
  const [boqItems, setBoqItems] = useState<BoqRef[]>([]);
  const [reports, setReports] = useState<SiteReportRow[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [reportDate, setReportDate] = useState(new Date().toISOString().slice(0, 10));
  const [weather, setWeather] = useState('Clear');
  const [notes, setNotes] = useState('');
  const [workBoqId, setWorkBoqId] = useState('');
  const [workQty, setWorkQty] = useState('');

  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [pendingReportId, setPendingReportId] = useState<string | null>(null);
  const [clientSyncId, setClientSyncId] = useState<string>(() => makeClientSyncId());
  const [duplicateConflict, setDuplicateConflict] = useState<{
    message: string;
    existingReportId?: string;
  } | null>(null);

  // Multi-photo upload state
  const [queuedPhotos, setQueuedPhotos] = useState<PreparedPhotoItem[]>([]);
  const [optimizePhotos, setOptimizePhotos] = useState(true);
  const [tagGps, setTagGps] = useState(true);
  const [preparingPhotos, setPreparingPhotos] = useState(false);

  // Form / upload feedback
  const [saving, setSaving] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [success, setSuccess] = useState('');

  // Historical photo gallery state
  const [galleryPhotos, setGalleryPhotos] = useState<SiteAttachmentRow[]>([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryPage, setGalleryPage] = useState(1);
  const [galleryPagination, setGalleryPagination] = useState({ total: 0, page: 1, limit: 24, totalPages: 1 });
  const [galleryViewMode, setGalleryViewMode] = useState<'grouped' | 'grid'>('grouped');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [filterBoqId, setFilterBoqId] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterSearch, setFilterSearch] = useState('');

  // Lightbox / Inspector modal state
  const [inspectedPhotos, setInspectedPhotos] = useState<SiteAttachmentRow[]>([]);
  const [inspectedIdx, setInspectedIdx] = useState<number>(0);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [editCaption, setEditCaption] = useState('');
  const [editCategory, setEditCategory] = useState('GENERAL');
  const [editBoqId, setEditBoqId] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  const queuedPhotosRef = useRef<PreparedPhotoItem[]>([]);
  queuedPhotosRef.current = queuedPhotos;
  const loadSeqRef = useRef(0);
  const gallerySeqRef = useRef(0);
  const loadedBoqProjectRef = useRef<string | null>(null);

  const speech = useSpeechDictation({
    defaultLang: i18n.language === 'ta' ? 'ta-IN' : 'en-IN',
    onFinalTranscript: useCallback((finalChunk: string) => {
      setNotes((prev) => formatDictationChunk(prev, finalChunk));
    }, []),
  });

  const voiceRecorder = useVoiceNoteRecorder();

  useEffect(() => {
    return () => {
      for (const p of queuedPhotosRef.current) {
        URL.revokeObjectURL(p.previewUrl);
      }
    };
  }, []);

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (!projectId) {
      setBoqItems([]);
      setReports([]);
      setProjectInfo(null);
      setProjectError('Please select a project before viewing or entering Daily Site Reports.');
      setLoadingData(false);
      return;
    }
    setLoadingData(true);
    setProjectError('');
    try {
      const [phraseRes, boqRes, repRes, projRes] = await Promise.all([
        api.get('/site-reports/phrases'),
        api.get(`/boq/projects/${projectId}/items`),
        api.get(`/site-reports/projects/${projectId}`),
        api.get(`/projects/${projectId}`),
      ]);
      if (seq !== loadSeqRef.current) return;
      setPhrases(Array.isArray(phraseRes.data?.data) ? phraseRes.data.data : []);
      const nextBoq: BoqRef[] = Array.isArray(boqRes.data?.data) ? boqRes.data.data : [];
      loadedBoqProjectRef.current = projectId;
      setBoqItems(nextBoq);
      setWorkBoqId((prev) => (prev && !nextBoq.some((b) => b.id === prev) ? '' : prev));
      setReports(Array.isArray(repRes.data?.data) ? repRes.data.data : []);

      const rawProj = projRes?.data?.data;
      if (rawProj && typeof rawProj === 'object' && !Array.isArray(rawProj) && (rawProj.id || rawProj.name)) {
        setProjectInfo(rawProj);
      } else {
        setProjectInfo(null);
      }
    } catch (err: unknown) {
      if (seq !== loadSeqRef.current) return;
      loadedBoqProjectRef.current = null;
      setBoqItems([]);
      setReports([]);
      setProjectInfo(null);
      const errMsg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        '';
      if (errMsg) {
        setProjectError(errMsg);
        setError(errMsg);
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoadingData(false);
      }
    }
  }, [projectId]);

  const loadGalleryPhotos = useCallback(
    async (targetPage = galleryPage) => {
      const seq = ++gallerySeqRef.current;
      if (!projectId) {
        setGalleryPhotos([]);
        setGalleryLoading(false);
        return;
      }
      setGalleryLoading(true);
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          limit: '24',
        });
        if (filterDateFrom) params.set('dateFrom', filterDateFrom);
        if (filterDateTo) params.set('dateTo', filterDateTo);
        if (filterBoqId) params.set('boqItemId', filterBoqId);
        if (filterCategory) params.set('category', filterCategory);
        if (filterSearch.trim()) params.set('q', filterSearch.trim());

        const res = await api.get(`/site-reports/projects/${projectId}/photos?${params.toString()}`);
        if (seq !== gallerySeqRef.current) return;
        setGalleryPhotos(Array.isArray(res.data?.data) ? res.data.data : []);
        if (res.data?.pagination) {
          setGalleryPagination(res.data.pagination);
        }
      } catch {
        if (seq !== gallerySeqRef.current) return;
        setGalleryPhotos([]);
        setError('Unable to load historical site photos. Check your connection and try again.');
      } finally {
        if (seq === gallerySeqRef.current) {
          setGalleryLoading(false);
        }
      }
    },
    [filterBoqId, filterCategory, filterDateFrom, filterDateTo, filterSearch, galleryPage, projectId]
  );

  useEffect(() => {
    for (const p of queuedPhotosRef.current) {
      URL.revokeObjectURL(p.previewUrl);
    }
    setQueuedPhotos([]);
    voiceRecorder.resetRecording();
    if (speech.isListening) speech.stopListening();

    loadedBoqProjectRef.current = null;
    setProjectInfo(null);
    setProjectError('');
    setBoqItems([]);
    setReports([]);
    setGalleryPhotos([]);
    setGalleryPage(1);
    setGalleryPagination({ total: 0, page: 1, limit: 24, totalPages: 1 });
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterBoqId('');
    setFilterCategory('');
    setFilterSearch('');
    setInspectedPhotos([]);
    setInspectedIdx(0);
    setZoomLevel(1);
    setEditBoqId('');
    setEditCaption('');
    setEditCategory('GENERAL');
    setEditingDraftId(null);
    setPendingReportId(null);
    setClientSyncId(makeClientSyncId());
    setDuplicateConflict(null);
    setError('');
    setWarning('');
    setSuccess('');

    setReportDate(new Date().toISOString().slice(0, 10));
    setNotes('');
    setWeather('Clear');
    setSelectedTags([]);
    setWorkBoqId('');
    setWorkQty('');

    if (draftKey) {
      const saved = localStorage.getItem(draftKey);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (parsed.reportDate) setReportDate(parsed.reportDate);
          setNotes(parsed.notes || '');
          setWeather(parsed.weather || 'Clear');
          setSelectedTags(Array.isArray(parsed.selectedTags) ? parsed.selectedTags : []);
          if (parsed.workBoqId) setWorkBoqId(parsed.workBoqId);
          if (parsed.workQty) setWorkQty(parsed.workQty);
        } catch {
          // Ignore corrupt local draft
        }
      }
    }

    loadData();
  }, [draftKey, loadData, projectId]);

  useEffect(() => {
    if (activeTab === 'gallery') {
      loadGalleryPhotos(galleryPage);
    }
  }, [activeTab, galleryPage, loadGalleryPhotos]);

  const selectedBoqItem = useMemo(
    () => boqItems.find((b) => b.id === workBoqId) || null,
    [boqItems, workBoqId]
  );

  const groupedGalleryPhotos = useMemo(() => {
    const groups = new Map<string, SiteAttachmentRow[]>();
    for (const p of galleryPhotos) {
      const dateKey = String(p.report?.reportDate || p.capturedAt || p.createdAt).slice(0, 10);
      const list = groups.get(dateKey) || [];
      list.push(p);
      groups.set(dateKey, list);
    }
    return Array.from(groups.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [galleryPhotos]);

  const activeInspectedPhoto = inspectedPhotos[inspectedIdx] || null;

  const openPhotoInspector = (photos: SiteAttachmentRow[], index: number) => {
    if (photos.length === 0) return;
    const target = photos[index] || photos[0];
    setInspectedPhotos(photos);
    setInspectedIdx(index);
    setZoomLevel(1);
    setEditCaption(target.caption || '');
    setEditCategory(target.category || 'GENERAL');
    setEditBoqId(target.boqItemId || '');
  };

  useEffect(() => {
    if (activeInspectedPhoto) {
      setEditCaption(activeInspectedPhoto.caption || '');
      setEditCategory(activeInspectedPhoto.category || 'GENERAL');
      setEditBoqId(activeInspectedPhoto.boqItemId || '');
      setZoomLevel(1);
    }
  }, [inspectedIdx, activeInspectedPhoto?.id]);

  const handleToggleSpeech = async () => {
    if (!speech.isListening && (voiceRecorder.status === 'recording' || voiceRecorder.status === 'paused')) {
      setWarning('Stop the active Audio Voice Note recording before starting Speak Note dictation.');
      return;
    }
    setWarning('');
    await speech.startListening();
  };

  const handleToggleVoiceNoteStart = async () => {
    if (speech.isListening) {
      speech.stopListening();
    }
    await voiceRecorder.startRecording();
  };

  const handlePhotoFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError('');
    setWarning('');
    setPreparingPhotos(true);

    const errors: string[] = [];
    const preparedList: PreparedPhotoItem[] = [];
    const gpsPromise = tagGps ? tryCaptureGpsCoordinates() : Promise.resolve(null);

    try {
      const gps = await gpsPromise;
      for (const file of Array.from(fileList)) {
        const validationErr = validatePhotoFile(file);
        if (validationErr) {
          errors.push(validationErr);
          continue;
        }
        const processed = await processSitePhoto(file, optimizePhotos);
        preparedList.push({
          localId: `photo-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
          file: processed.finalFile,
          thumbnailBlob: processed.thumbnailBlob,
          previewUrl: processed.previewUrl,
          originalName: file.name,
          sizeBytes: processed.finalFile.size,
          width: processed.width,
          height: processed.height,
          caption: '',
          category: 'GENERAL',
          boqItemId: workBoqId || '',
          gpsLat: gps?.lat ?? null,
          gpsLng: gps?.lng ?? null,
          gpsAccuracy: gps?.accuracy ?? null,
          capturedAt: new Date(file.lastModified || Date.now()).toISOString(),
          uploadStatus: 'pending',
          uploadProgress: 0,
        });
      }

      if (preparedList.length > 0) {
        setQueuedPhotos((prev) => [...prev, ...preparedList]);
      }
      if (errors.length > 0) {
        setError(errors.join(' '));
      }
    } finally {
      setPreparingPhotos(false);
    }
  };

  const removeQueuedPhoto = (localId: string) => {
    setQueuedPhotos((prev) => {
      const target = prev.find((p) => p.localId === localId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.localId !== localId);
    });
  };

  const updateQueuedPhoto = (localId: string, patch: Partial<PreparedPhotoItem>) => {
    setQueuedPhotos((prev) => prev.map((p) => (p.localId === localId ? { ...p, ...patch } : p)));
  };

  const togglePhrase = (phrase: PhraseItem) => {
    const exists = selectedTags.includes(phrase.id);
    const nextTags = exists
      ? selectedTags.filter((id) => id !== phrase.id)
      : [...selectedTags, phrase.id];
    setSelectedTags(nextTags);
    if (!exists) {
      const text = i18n.language === 'ta' ? phrase.ta : phrase.en;
      setNotes((prev) => (prev ? `${prev}\n• ${text}` : `• ${text}`));
    }
  };

  const clearFormOnly = () => {
    // Never delete already persisted photos on the server — only clear unsaved form inputs
    localStorage.removeItem(draftKey);
    for (const p of queuedPhotos) {
      URL.revokeObjectURL(p.previewUrl);
    }
    setQueuedPhotos([]);
    voiceRecorder.resetRecording();
    if (speech.isListening) speech.stopListening();
    setNotes('');
    setSelectedTags([]);
    setWorkBoqId('');
    setWorkQty('');
    setEditingDraftId(null);
    setPendingReportId(null);
    setDuplicateConflict(null);
    setClientSyncId(makeClientSyncId());
    setError('');
    setWarning('');
    setSuccess('Form inputs cleared. Any already submitted reports or uploaded photos remain safely preserved.');
  };

  const validateReportForm = (targetStatus: 'DRAFT' | 'SUBMITTED'): string | null => {
    if (!projectId || projectError) {
      return projectError || 'Please select a valid project before submitting a Daily Site Report.';
    }
    if (!reportDate || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
      return 'Please select a valid Report Date.';
    }
    if (workBoqId && loadedBoqProjectRef.current === projectId && !boqItems.some((b) => b.id === workBoqId)) {
      return 'Selected BOQ item does not belong to the active project.';
    }
    if (workQty.trim() !== '') {
      const num = Number(workQty);
      if (!Number.isFinite(num) || num <= 0) {
        return 'Quantity Executed must be a valid number greater than 0.';
      }
      if (!workBoqId) {
        return 'Please select the matching BOQ Item for the Quantity Executed.';
      }
      if (
        selectedBoqItem &&
        ['nos', 'shift'].includes(selectedBoqItem.unit.toLowerCase()) &&
        !Number.isInteger(num)
      ) {
        setWarning(
          `Note: Selected BOQ unit is "${selectedBoqItem.unit}", which is typically a whole number.`
        );
      }
    } else if (workBoqId && targetStatus === 'SUBMITTED') {
      return 'Please enter Quantity Executed for the selected BOQ Item, or clear the BOQ selection.';
    }

    if (
      targetStatus === 'SUBMITTED' &&
      !notes.trim() &&
      selectedTags.length === 0 &&
      !workBoqId &&
      queuedPhotos.length === 0 &&
      !voiceRecorder.voiceBlob &&
      !editingDraftId
    ) {
      return 'Please add site notes, a status phrase, work progress, a photo, or a voice note before submitting.';
    }

    return null;
  };

  const uploadAttachmentsForReport = async (reportId: string): Promise<{ failedCount: number }> => {
    if (!projectId) return { failedCount: 0 };
    let failedCount = 0;

    for (const photo of queuedPhotosRef.current) {
      if (photo.uploadStatus === 'uploaded') continue;
      updateQueuedPhoto(photo.localId, { uploadStatus: 'uploading', uploadProgress: 0, errorMessage: undefined });
      try {
        const fd = new FormData();
        fd.append('file', photo.file, photo.originalName);
        if (photo.thumbnailBlob) {
          fd.append('thumbnail', photo.thumbnailBlob, `thumb-${photo.originalName}.jpg`);
        }
        if (photo.caption.trim()) fd.append('caption', photo.caption.trim());
        fd.append('category', photo.category || 'GENERAL');
        if (photo.boqItemId) fd.append('boqItemId', photo.boqItemId);
        if (photo.gpsLat !== null && photo.gpsLng !== null) {
          fd.append('gpsLat', String(photo.gpsLat));
          fd.append('gpsLng', String(photo.gpsLng));
          if (photo.gpsAccuracy !== null) fd.append('gpsAccuracy', String(photo.gpsAccuracy));
        }
        if (photo.width) fd.append('width', String(photo.width));
        if (photo.height) fd.append('height', String(photo.height));
        fd.append('capturedAt', photo.capturedAt);

        await api.post(`/site-reports/projects/${projectId}/${reportId}/attachments`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (evt) => {
            if (evt.total) {
              const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
              updateQueuedPhoto(photo.localId, { uploadProgress: pct });
            }
          },
        });
        updateQueuedPhoto(photo.localId, { uploadStatus: 'uploaded', uploadProgress: 100 });
      } catch (err: unknown) {
        failedCount++;
        const status = (err as { response?: { status?: number } })?.response?.status;
        const msg =
          status === 413
            ? 'File exceeds the 4.5 MB request limit. Enable photo compression or upload a smaller file.'
            : (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
              'Photo upload failed';
        updateQueuedPhoto(photo.localId, { uploadStatus: 'error', errorMessage: msg });
      }
    }

    if (voiceRecorder.voiceBlob) {
      try {
        const ext = voiceRecorder.voiceBlob.type.includes('mp4')
          ? 'm4a'
          : voiceRecorder.voiceBlob.type.includes('ogg')
            ? 'ogg'
            : 'webm';
        const fd = new FormData();
        fd.append('file', voiceRecorder.voiceBlob, `voice-note-${Date.now()}.${ext}`);
        await api.post(`/site-reports/projects/${projectId}/${reportId}/attachments`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        voiceRecorder.resetRecording();
      } catch {
        failedCount++;
      }
    }

    return { failedCount };
  };

  const persistReport = async (targetStatus: 'DRAFT' | 'SUBMITTED', allowDuplicate = false) => {
    if (!projectId || projectError) {
      setError(projectError || 'Please select a valid project before saving a Daily Site Report.');
      return;
    }
    setError('');
    setSuccess('');
    setDuplicateConflict(null);

    const validationError = validateReportForm(targetStatus);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);

    // Always keep local safety backup on device
    localStorage.setItem(
      draftKey,
      JSON.stringify({ reportDate, weather, notes, selectedTags, workBoqId, workQty })
    );

    const workEntries =
      workBoqId && Number(workQty) > 0
        ? [{ boqItemId: workBoqId, quantityDone: Number(workQty) }]
        : [];

    const dsrPayload = {
      reportDate,
      weather,
      summaryEn: i18n.language === 'ta' ? null : notes || null,
      summaryTa: i18n.language === 'ta' ? notes || null : null,
      predefinedTags: selectedTags,
      status: targetStatus,
      allowDuplicate,
      clientSyncId,
      workEntries,
    };

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (targetStatus === 'SUBMITTED') {
          await queueOfflineMutation(projectId, 'DSR', dsrPayload);
          localStorage.removeItem(draftKey);
          setSuccess('Saved to offline queue. Will auto-sync when connection returns.');
        } else {
          setSuccess('Draft saved locally on device while offline.');
        }
        setSaving(false);
        return;
      }

      let reportId = pendingReportId || editingDraftId;
      if (!reportId) {
        const res = await api.post(`/site-reports/projects/${projectId}`, dsrPayload);
        reportId = res.data?.data?.id || null;
      } else {
        await api.patch(`/site-reports/projects/${projectId}/${reportId}`, {
          reportDate,
          weather,
          summaryEn: dsrPayload.summaryEn,
          summaryTa: dsrPayload.summaryTa,
          predefinedTags: selectedTags,
          status: targetStatus,
          workEntries,
        });
      }

      if (!reportId) {
        setError('Server did not return a report identifier. Your entries remain safely preserved.');
        setSaving(false);
        return;
      }

      const { failedCount } = await uploadAttachmentsForReport(reportId);
      if (failedCount > 0) {
        setPendingReportId(reportId);
        setWarning(
          `Report saved, but ${failedCount} attachment(s) failed to upload. Use "Retry Failed Uploads" below — do not re-submit a duplicate report.`
        );
        await loadData();
        setSaving(false);
        return;
      }

      // Complete success confirmed by backend
      localStorage.removeItem(draftKey);
      for (const p of queuedPhotosRef.current) {
        URL.revokeObjectURL(p.previewUrl);
      }
      setQueuedPhotos([]);
      voiceRecorder.resetRecording();
      setNotes('');
      setSelectedTags([]);
      setWorkBoqId('');
      setWorkQty('');
      setEditingDraftId(null);
      setPendingReportId(null);
      setClientSyncId(makeClientSyncId());
      setSuccess(
        targetStatus === 'DRAFT'
          ? 'Draft Daily Site Report saved to server.'
          : 'Daily Site Report submitted and confirmed by server.'
      );
      await loadData();
    } catch (err: unknown) {
      const resp = (err as { response?: { status?: number; data?: { error?: string; code?: string; existingReportId?: string } } })?.response;
      if (!resp) {
        if (targetStatus === 'SUBMITTED') {
          await queueOfflineMutation(projectId, 'DSR', dsrPayload);
          setSuccess('Network unavailable — DSR queued safely offline for auto-sync.');
        } else {
          setWarning('Server unreachable — draft saved locally on your device.');
        }
      } else if (resp.status === 409) {
        setDuplicateConflict({
          message: resp.data?.error || 'A report already exists for this date.',
          existingReportId: resp.data?.existingReportId,
        });
      } else {
        setError(resp.data?.error || 'Failed to save Daily Site Report. Your data has not been lost.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRetryFailedUploads = async () => {
    if (!pendingReportId) return;
    setSaving(true);
    setError('');
    setWarning('');
    const { failedCount } = await uploadAttachmentsForReport(pendingReportId);
    if (failedCount > 0) {
      setWarning(`${failedCount} attachment(s) still failed. Check file size/format or network and retry.`);
    } else {
      for (const p of queuedPhotosRef.current) {
        URL.revokeObjectURL(p.previewUrl);
      }
      setQueuedPhotos([]);
      setPendingReportId(null);
      localStorage.removeItem(draftKey);
      setNotes('');
      setSelectedTags([]);
      setWorkBoqId('');
      setWorkQty('');
      setClientSyncId(makeClientSyncId());
      setSuccess('All remaining attachments uploaded and linked to your report.');
      await loadData();
    }
    setSaving(false);
  };

  const handleReopenDraft = (rep: SiteReportRow) => {
    setEditingDraftId(rep.id);
    setPendingReportId(null);
    setReportDate(String(rep.reportDate).slice(0, 10));
    setWeather(rep.weather || 'Clear');
    setNotes(rep.summaryTa || rep.summaryEn || '');
    setSelectedTags(Array.isArray(rep.predefinedTags) ? rep.predefinedTags : []);
    if (rep.workEntries.length > 0) {
      const first = rep.workEntries[0];
      setWorkBoqId(first.boqItemId || first.boqItem.id || '');
      setWorkQty(String(first.quantityDone));
    } else {
      setWorkBoqId('');
      setWorkQty('');
    }
    setActiveTab('capture');
    setSuccess(`Loaded Draft (${String(rep.reportDate).slice(0, 10)}) into editor. Make changes and Submit when ready.`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleApprove = async (reportId: string) => {
    if (!projectId) return;
    try {
      await api.patch(`/site-reports/projects/${projectId}/${reportId}/approve`);
      setSuccess('Daily Site Report approved.');
      await loadData();
    } catch {
      setError('Failed to approve Daily Site Report.');
    }
  };

  const handleSaveAttachmentMeta = async () => {
    if (!projectId || !activeInspectedPhoto) return;
    setSavingMeta(true);
    try {
      const res = await api.patch(
        `/site-reports/projects/${projectId}/attachments/${activeInspectedPhoto.id}`,
        {
          caption: editCaption.trim() || null,
          category: editCategory,
          boqItemId: editBoqId || null,
        }
      );
      const updated = res.data?.data as SiteAttachmentRow;
      setInspectedPhotos((prev) =>
        prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
      );
      setGalleryPhotos((prev) =>
        prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
      );
      setSuccess('Photo documentation metadata updated.');
      await loadData();
    } catch {
      setError('Failed to update photo metadata.');
    } finally {
      setSavingMeta(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('dsr.title')}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Bilingual voice dictation, permanent construction photo archive, voice notes &amp; measurement linkage
          </p>
          {projectInfo && (
            <p className="text-xs font-semibold text-slate-800 mt-1.5 inline-flex items-center gap-2 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-md">
              <span>Project:</span>
              <span className="font-mono text-slate-900">{projectInfo.code || projectInfo.id}</span>
              <span>— {projectInfo.name}</span>
              {projectInfo.projectType && <span className="text-slate-600">({projectInfo.projectType})</span>}
            </p>
          )}
        </div>

        <div className="inline-flex rounded-xl bg-slate-200 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('capture')}
            className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${
              activeTab === 'capture'
                ? 'bg-slate-900 text-white'
                : 'text-slate-800 hover:bg-slate-300'
            }`}
          >
            {t('dsr.dailyReportTab')}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('gallery')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold transition-colors ${
              activeTab === 'gallery'
                ? 'bg-amber-600 text-white'
                : 'text-slate-800 hover:bg-slate-300'
            }`}
          >
            <ImageIcon className="w-4 h-4" aria-hidden="true" />
            <span>{t('dsr.photoGalleryTab')}</span>
          </button>
        </div>
      </div>

      {error && <FormAlert type="error" message={error} />}
      {!error && projectError && <FormAlert type="error" message={projectError} />}
      {warning && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-sm flex flex-wrap items-center justify-between gap-2">
          <span>{warning}</span>
          {pendingReportId && queuedPhotos.some((p) => p.uploadStatus === 'error') && (
            <button
              type="button"
              onClick={handleRetryFailedUploads}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry Failed Uploads</span>
            </button>
          )}
        </div>
      )}
      {duplicateConflict && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-400 text-amber-950 space-y-2 text-sm">
          <div className="font-bold">{duplicateConflict.message}</div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => persistReport('SUBMITTED', true)}
              disabled={saving}
              className="px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold"
            >
              Submit Additional Report for {reportDate}
            </button>
            <button
              type="button"
              onClick={() => setDuplicateConflict(null)}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-800 text-xs font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {success && <FormAlert type="success" message={success} />}

      {activeTab === 'capture' && (
        <>
          {can('dsr:write') && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                persistReport('SUBMITTED', false);
              }}
              className="bg-white rounded-xl border border-slate-200 p-5 space-y-5"
            >
              {editingDraftId && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950">
                  <span className="font-bold">Editing Saved Draft ({reportDate})</span>
                  <button
                    type="button"
                    onClick={clearFormOnly}
                    className="underline font-semibold text-amber-900"
                  >
                    Start New Report
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="dsr-date" className="block text-sm font-semibold text-slate-800 mb-1">
                    {t('dsr.reportDate')}
                  </label>
                  <input
                    id="dsr-date"
                    type="date"
                    required
                    value={reportDate}
                    onChange={(e) => setReportDate(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="dsr-weather" className="block text-sm font-semibold text-slate-800 mb-1">
                    {t('dsr.weather')}
                  </label>
                  <select
                    id="dsr-weather"
                    value={weather}
                    onChange={(e) => setWeather(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="Clear">Clear / Sunny</option>
                    <option value="Cloudy">Cloudy</option>
                    <option value="Rainy">Rainy / Wet Site</option>
                    <option value="Hot">Extreme Heat</option>
                  </select>
                </div>
              </div>

              {/* Pre-defined Bilingual Quick-Tap Phrases */}
              <div>
                <div className="text-sm font-semibold text-slate-800 mb-2">{t('dsr.quickPhrases')}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {phrases.map((p) => {
                    const active = selectedTags.includes(p.id);
                    const Icon = PHRASE_ICONS[p.id] || CheckCircle2;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => togglePhrase(p)}
                        className={`flex items-center gap-3 p-3.5 rounded-xl border text-left text-sm font-semibold transition-colors ${
                          active
                            ? 'bg-amber-50 border-amber-600 text-amber-950'
                            : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-5 h-5 shrink-0 text-amber-700" aria-hidden="true" />
                        <span>{i18n.language === 'ta' ? p.ta : p.en}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Work Done Against BOQ */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="sm:col-span-2">
                  <label htmlFor="dsr-boq" className="block text-sm font-semibold text-slate-800 mb-1">
                    {t('dsr.workDone')} (BOQ Item)
                  </label>
                  <select
                    id="dsr-boq"
                    value={workBoqId}
                    onChange={(e) => setWorkBoqId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    <option value="">
                      {loadingData
                        ? 'Loading project BOQ items...'
                        : boqItems.length === 0
                        ? '-- No BOQ items created for this project yet --'
                        : '-- Optional: Select BOQ Item --'}
                    </option>
                    {boqItems.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.itemCode} — {b.description.slice(0, 60)} ({b.unit})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="dsr-qty" className="block text-sm font-semibold text-slate-800 mb-1">
                    Quantity Executed {selectedBoqItem ? `(${selectedBoqItem.unit})` : ''}
                  </label>
                  <input
                    id="dsr-qty"
                    type="number"
                    step="0.001"
                    min="0"
                    value={workQty}
                    onChange={(e) => setWorkQty(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              </div>

              {/* Site Notes + Speak Note (Voice-to-Text) */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="dsr-notes" className="text-sm font-semibold text-slate-800">
                    {t('dsr.notes')}
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="speech-lang-select" className="sr-only">
                      {t('dsr.speechLang')}
                    </label>
                    <select
                      id="speech-lang-select"
                      value={speech.speechLang}
                      disabled={speech.isListening}
                      onChange={(e) => speech.setSpeechLang(e.target.value as SpeechLanguageOption)}
                      className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                    >
                      <option value="en-IN">Speech: English (India)</option>
                      <option value="ta-IN">Speech: Tamil (India)</option>
                      <option value="mixed">Speech: Tamil + English (Mixed)</option>
                    </select>

                    {speech.speechLang === 'mixed' && (
                      <>
                        <label htmlFor="mixed-locale-select" className="sr-only">
                          Primary Speech Locale
                        </label>
                        <select
                          id="mixed-locale-select"
                          value={speech.mixedPrimaryLocale}
                          disabled={speech.isListening}
                          onChange={(e) =>
                            speech.setMixedPrimaryLocale(e.target.value as 'ta-IN' | 'en-IN')
                          }
                          className="px-2.5 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-medium text-slate-700"
                        >
                          <option value="ta-IN">Primary: Tamil</option>
                          <option value="en-IN">Primary: English</option>
                        </select>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={handleToggleSpeech}
                      aria-pressed={speech.isListening}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-bold transition-colors ${
                        speech.isListening
                          ? 'bg-red-600 border-red-700 text-white'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      {speech.isListening ? (
                        <>
                          <Square className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('dsr.stopListening')}</span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-4 h-4 text-amber-700" aria-hidden="true" />
                          <span>{t('dsr.voiceDictate')}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {speech.speechLang === 'mixed' && (
                  <p className="text-[11px] text-slate-600">
                    Mixed Tamil-English recognition depends on your browser&apos;s speech engine using the primary locale; you can edit any word directly below before submitting.
                  </p>
                )}

                {speech.isListening && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950"
                  >
                    <span className="inline-block w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse" />
                    <span className="font-bold">Microphone Listening ({speech.speechLang === 'mixed' ? speech.mixedPrimaryLocale : speech.speechLang})</span>
                    {speech.interimTranscript && (
                      <span className="italic text-slate-700">
                        — Live preview: &ldquo;{speech.interimTranscript}&rdquo;
                      </span>
                    )}
                  </div>
                )}

                {speech.speechError && <FormAlert type="error" message={speech.speechError} />}

                <textarea
                  id="dsr-notes"
                  rows={4}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Type site progress notes or click Speak Note to dictate..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white"
                />
              </div>

              {/* Site Photos (Multi-Photo Documentation) & Audio Voice Note */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                {/* Photos */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">Site Photo Documentation</span>
                    <div className="flex items-center gap-3 text-xs text-slate-700">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={optimizePhotos}
                          onChange={(e) => setOptimizePhotos(e.target.checked)}
                        />
                        <span>Compress &gt;2.5MB</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tagGps}
                          onChange={(e) => setTagGps(e.target.checked)}
                        />
                        <span>Tag GPS</span>
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <label
                      htmlFor="dsr-photo-upload"
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-900 text-sm font-semibold cursor-pointer"
                    >
                      <Camera className="w-5 h-5 text-amber-700" aria-hidden="true" />
                      <span>{preparingPhotos ? 'Preparing...' : t('dsr.photoAttach')}</span>
                      <input
                        id="dsr-photo-upload"
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                        capture="environment"
                        className="sr-only"
                        onChange={(e) => {
                          handlePhotoFilesSelected(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>

                  {queuedPhotos.length > 0 && (
                    <div className="space-y-2.5">
                      {queuedPhotos.map((p, idx) => (
                        <div
                          key={p.localId}
                          className="bg-white rounded-lg border border-slate-200 p-3 flex gap-3 items-start"
                        >
                          <img
                            src={p.previewUrl}
                            alt={p.caption || p.originalName}
                            className="w-20 h-20 object-cover rounded-lg border border-slate-200 shrink-0"
                          />
                          <div className="flex-1 min-w-0 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-800 truncate">
                                {p.originalName}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeQueuedPhoto(p.localId)}
                                aria-label={`Remove photo ${p.originalName}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-red-700 hover:bg-red-50 font-semibold"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Remove</span>
                              </button>
                            </div>
                            <div className="text-[11px] text-slate-600 flex flex-wrap gap-2">
                              <span>{(p.sizeBytes / 1024).toFixed(0)} KB</span>
                              {p.width && p.height && <span>{p.width}×{p.height}px</span>}
                              {p.gpsLat !== null && p.gpsLng !== null && (
                                <span className="inline-flex items-center gap-0.5 text-emerald-700">
                                  <MapPin className="w-3 h-3" aria-hidden="true" />
                                  {p.gpsLat.toFixed(4)}, {p.gpsLng.toFixed(4)}
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label htmlFor={`photo-cap-${idx}`} className="sr-only">
                                  Photo Caption
                                </label>
                                <input
                                  id={`photo-cap-${idx}`}
                                  value={p.caption}
                                  onChange={(e) => updateQueuedPhoto(p.localId, { caption: e.target.value })}
                                  placeholder="Description / caption..."
                                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs"
                                />
                              </div>
                              <div>
                                <label htmlFor={`photo-cat-${idx}`} className="sr-only">
                                  Photo Category
                                </label>
                                <select
                                  id={`photo-cat-${idx}`}
                                  value={p.category}
                                  onChange={(e) => updateQueuedPhoto(p.localId, { category: e.target.value })}
                                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs bg-white"
                                >
                                  {PHOTO_CATEGORIES.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat.replace('_', ' ')}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div>
                              <label htmlFor={`photo-boq-${idx}`} className="sr-only">
                                Related BOQ Item
                              </label>
                              <select
                                id={`photo-boq-${idx}`}
                                value={p.boqItemId}
                                onChange={(e) => updateQueuedPhoto(p.localId, { boqItemId: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs bg-white"
                              >
                                <option value="">-- Optional BOQ Item Link --</option>
                                {boqItems.map((b) => (
                                  <option key={b.id} value={b.id}>
                                    {b.itemCode} — {b.description.slice(0, 45)}
                                  </option>
                                ))}
                              </select>
                            </div>

                            {p.uploadStatus === 'uploading' && (
                              <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                                <div
                                  className="bg-amber-600 h-2 transition-all"
                                  style={{ width: `${p.uploadProgress}%` }}
                                />
                              </div>
                            )}
                            {p.uploadStatus === 'uploaded' && (
                              <div className="text-[11px] font-bold text-emerald-700">Uploaded &amp; stored permanently</div>
                            )}
                            {p.uploadStatus === 'error' && (
                              <div className="text-[11px] font-bold text-red-700">{p.errorMessage || 'Upload failed'}</div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Audio Voice Note (Independent Recording) */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900">Audio Voice Note (File)</span>
                    {(voiceRecorder.status === 'recording' || voiceRecorder.status === 'paused') && (
                      <span className="text-xs font-mono font-bold text-red-700">
                        {voiceRecorder.status === 'paused' ? 'PAUSED' : 'REC'} {formatSeconds(voiceRecorder.durationSec)}
                      </span>
                    )}
                  </div>

                  {voiceRecorder.recorderError && (
                    <FormAlert type="error" message={voiceRecorder.recorderError} />
                  )}

                  <div className="flex flex-wrap gap-2">
                    {voiceRecorder.status === 'idle' && (
                      <button
                        type="button"
                        onClick={handleToggleVoiceNoteStart}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-900 text-sm font-semibold"
                      >
                        <Mic className="w-5 h-5 text-slate-700" aria-hidden="true" />
                        <span>{t('dsr.voiceAttach')}</span>
                      </button>
                    )}

                    {(voiceRecorder.status === 'recording' || voiceRecorder.status === 'paused') && (
                      <>
                        {voiceRecorder.canPause && (
                          <button
                            type="button"
                            onClick={
                              voiceRecorder.status === 'recording'
                                ? voiceRecorder.pauseRecording
                                : voiceRecorder.resumeRecording
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-amber-400 bg-amber-50 text-amber-950 text-xs font-bold"
                          >
                            {voiceRecorder.status === 'recording' ? (
                              <>
                                <Pause className="w-4 h-4" aria-hidden="true" />
                                <span>Pause</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-4 h-4" aria-hidden="true" />
                                <span>Resume</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={voiceRecorder.stopRecording}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-red-600 text-white text-sm font-bold"
                        >
                          <Square className="w-4 h-4" aria-hidden="true" />
                          <span>Stop Recording</span>
                        </button>
                      </>
                    )}

                    {voiceRecorder.status === 'recorded' && (
                      <button
                        type="button"
                        onClick={voiceRecorder.resetRecording}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-red-300 bg-white text-red-700 text-xs font-bold"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                        <span>Delete &amp; Re-record</span>
                      </button>
                    )}
                  </div>

                  {voiceRecorder.previewUrl && (
                    <div className="bg-white p-2.5 rounded-lg border border-slate-200 space-y-1">
                      <div className="text-xs font-semibold text-slate-700">
                        Voice Note Ready ({formatSeconds(voiceRecorder.durationSec)})
                      </div>
                      <audio controls src={voiceRecorder.previewUrl} className="w-full h-9" />
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-200">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm disabled:opacity-60"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>{saving ? t('app.loading') : t('dsr.submitReport')}</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => persistReport('DRAFT', false)}
                  className="inline-flex items-center gap-2 px-4 py-3 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold text-sm hover:bg-slate-50"
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>{t('dsr.saveDraft')}</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={clearFormOnly}
                  className="inline-flex items-center gap-2 px-4 py-3 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold text-sm hover:bg-slate-50"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  <span>Clear / Undo</span>
                </button>
              </div>
            </form>
          )}

          {/* Recent Site Reports */}
          <section className="space-y-3">
            <h2 className="text-lg font-bold text-slate-900">
              Recent Daily Reports ({reports.length})
              {loadingData && <span className="text-xs font-normal text-slate-500 ml-2">Refreshing...</span>}
            </h2>

            {reports.length === 0 && !loadingData && (
              <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-sm text-slate-600">
                No Daily Site Reports recorded for this project yet.
              </div>
            )}

            {reports.map((rep) => {
              const repPhotos = (rep.attachments || []).filter((a) => a.attachmentType === 'PHOTO');
              const repAudio = (rep.attachments || []).filter((a) => a.attachmentType === 'VOICE_NOTE');
              return (
                <article key={rep.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">
                        {String(rep.reportDate).slice(0, 10)} · {rep.weather || 'Site Log'}
                      </div>
                      <div className="text-xs text-slate-500">
                        {rep.submittedBy ? `By ${rep.submittedBy.name}` : 'Site Entry'} ·{' '}
                        {new Date(rep.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        label={rep.status}
                        tone={
                          rep.status === 'APPROVED'
                            ? 'emerald'
                            : rep.status === 'DRAFT'
                              ? 'slate'
                              : 'amber'
                        }
                      />
                      {rep.status === 'DRAFT' && can('dsr:write') && (
                        <button
                          type="button"
                          onClick={() => handleReopenDraft(rep)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                        >
                          <FileEdit className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('dsr.reopenDraft')}</span>
                        </button>
                      )}
                      {rep.status !== 'APPROVED' && can('dsr:approve') && (
                        <button
                          type="button"
                          onClick={() => handleApprove(rep.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold"
                        >
                          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                          <span>{t('dsr.approve')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {rep.summaryEn && (
                    <p className="text-sm text-slate-700 whitespace-pre-line">{rep.summaryEn}</p>
                  )}
                  {rep.summaryTa && rep.summaryTa !== rep.summaryEn && (
                    <p className="text-sm text-slate-700 whitespace-pre-line">{rep.summaryTa}</p>
                  )}

                  {rep.workEntries.length > 0 && (
                    <div className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-lg space-y-1">
                      {rep.workEntries.map((w) => (
                        <div key={w.id}>
                          <strong>{w.boqItem.itemCode}</strong>: {w.quantityDone} {w.boqItem.unit} —{' '}
                          {w.boqItem.description}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Persisted Site Photos Strip */}
                  {repPhotos.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-slate-700">
                        Site Photos ({repPhotos.length})
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                        {repPhotos.map((photo, idx) => (
                          <button
                            key={photo.id}
                            type="button"
                            onClick={() =>
                              openPhotoInspector(
                                repPhotos.map((p) => ({
                                  ...p,
                                  report: {
                                    id: rep.id,
                                    reportDate: rep.reportDate,
                                    weather: rep.weather,
                                    status: rep.status,
                                  },
                                })),
                                idx
                              )
                            }
                            className="group text-left rounded-lg border border-slate-200 overflow-hidden bg-slate-50 hover:border-amber-500"
                          >
                            <div className="h-24 w-full">
                              <AuthenticatedImage
                                src={`/site-reports/projects/${projectId}/attachments/${photo.id}/file?variant=thumb`}
                                alt={photo.caption || photo.fileName}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                            </div>
                            <div className="p-1.5 text-[11px] text-slate-700 truncate">
                              {photo.caption || photo.category || photo.fileName}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Persisted Voice Note Audio Playback */}
                  {repAudio.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-slate-700">
                        Voice Notes ({repAudio.length})
                      </div>
                      <div className="space-y-2">
                        {repAudio.map((aud) => (
                          <div key={aud.id} className="bg-slate-50 p-2 rounded-lg border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                            <AuthenticatedAudio
                              src={`/site-reports/projects/${projectId}/attachments/${aud.id}/file`}
                              title={aud.fileName}
                            />
                            <span className="text-[11px] text-slate-500">
                              {aud.createdBy?.name || 'Site Team'} · {new Date(aud.createdAt).toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        </>
      )}

      {/* Historical Photo Gallery Tab (Priority 3 & 4) */}
      {activeTab === 'gallery' && (
        <section className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Historical Site Photo Archive ({galleryPagination.total})
              </h2>
              <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setGalleryViewMode('grouped')}
                  className={`px-3 py-1.5 ${galleryViewMode === 'grouped' ? 'bg-slate-900 text-white' : 'bg-white text-slate-800'}`}
                >
                  Grouped by Date
                </button>
                <button
                  type="button"
                  onClick={() => setGalleryViewMode('grid')}
                  className={`px-3 py-1.5 ${galleryViewMode === 'grid' ? 'bg-slate-900 text-white' : 'bg-white text-slate-800'}`}
                >
                  Grid View
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label htmlFor="gal-from" className="block text-xs font-semibold text-slate-700 mb-1">
                  Date From
                </label>
                <input
                  id="gal-from"
                  type="date"
                  value={filterDateFrom}
                  onChange={(e) => {
                    setFilterDateFrom(e.target.value);
                    setGalleryPage(1);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label htmlFor="gal-to" className="block text-xs font-semibold text-slate-700 mb-1">
                  Date To
                </label>
                <input
                  id="gal-to"
                  type="date"
                  value={filterDateTo}
                  onChange={(e) => {
                    setFilterDateTo(e.target.value);
                    setGalleryPage(1);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label htmlFor="gal-boq" className="block text-xs font-semibold text-slate-700 mb-1">
                  BOQ Item / Activity
                </label>
                <select
                  id="gal-boq"
                  value={filterBoqId}
                  onChange={(e) => {
                    setFilterBoqId(e.target.value);
                    setGalleryPage(1);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="">All BOQ Items</option>
                  {boqItems.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.itemCode} — {b.description.slice(0, 35)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="gal-cat" className="block text-xs font-semibold text-slate-700 mb-1">
                  Category
                </label>
                <select
                  id="gal-cat"
                  value={filterCategory}
                  onChange={(e) => {
                    setFilterCategory(e.target.value);
                    setGalleryPage(1);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="">All Categories</option>
                  {PHOTO_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="gal-search" className="block text-xs font-semibold text-slate-700 mb-1">
                  Search Caption / Notes
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" aria-hidden="true" />
                  <input
                    id="gal-search"
                    value={filterSearch}
                    onChange={(e) => {
                      setFilterSearch(e.target.value);
                      setGalleryPage(1);
                    }}
                    placeholder="Rebar, culvert, M25..."
                    className="w-full pl-8 pr-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
              </div>
            </div>
          </div>

          {galleryLoading ? (
            <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-600">
              Loading archival photos...
            </div>
          ) : galleryPhotos.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-600">
              No site photos match your selected filters yet.
            </div>
          ) : galleryViewMode === 'grouped' ? (
            <div className="space-y-5">
              {groupedGalleryPhotos.map(([dateKey, items]) => (
                <div key={dateKey} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <h3 className="font-bold text-slate-900 text-sm">
                      Report Date: {dateKey} ({items.length} photo{items.length > 1 ? 's' : ''})
                    </h3>
                    {items[0]?.report?.weather && (
                      <span className="text-xs text-slate-600">{items[0].report.weather}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {items.map((p) => {
                      const flatIndex = galleryPhotos.findIndex((x) => x.id === p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => openPhotoInspector(galleryPhotos, flatIndex >= 0 ? flatIndex : 0)}
                          className="text-left rounded-xl border border-slate-200 overflow-hidden hover:border-amber-500 bg-slate-50"
                        >
                          <div className="h-36 w-full">
                            <AuthenticatedImage
                              src={`/site-reports/projects/${projectId}/attachments/${p.id}/file?variant=thumb`}
                              alt={p.caption || p.fileName}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="p-2.5 space-y-1">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {p.caption || p.fileName}
                            </div>
                            <div className="flex flex-wrap gap-1 text-[10px]">
                              {p.category && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 font-semibold">
                                  {p.category}
                                </span>
                              )}
                              {p.boqItem && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-mono font-bold">
                                  {p.boqItem.itemCode}
                                </span>
                              )}
                              {p.measurementEvidence && p.measurementEvidence.length > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold">
                                  MB ({p.measurementEvidence.length})
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {p.createdBy?.name || 'Site Engineer'} · {new Date(p.createdAt).toLocaleString()}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {galleryPhotos.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => openPhotoInspector(galleryPhotos, idx)}
                  className="text-left rounded-xl border border-slate-200 overflow-hidden hover:border-amber-500 bg-white"
                >
                  <div className="h-36 w-full">
                    <AuthenticatedImage
                      src={`/site-reports/projects/${projectId}/attachments/${p.id}/file?variant=thumb`}
                      alt={p.caption || p.fileName}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-2.5 space-y-1">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {p.caption || p.fileName}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {String(p.report?.reportDate || p.createdAt).slice(0, 10)} · {p.boqItem?.itemCode || p.category || 'GENERAL'}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {galleryPagination.totalPages > 1 && (
            <div className="flex items-center justify-between bg-white px-4 py-3 rounded-xl border border-slate-200 text-xs">
              <span>
                Page {galleryPagination.page} of {galleryPagination.totalPages} ({galleryPagination.total} photos)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={galleryPage <= 1}
                  onClick={() => setGalleryPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded border border-slate-300 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={galleryPage >= galleryPagination.totalPages}
                  onClick={() => setGalleryPage((p) => p + 1)}
                  className="px-3 py-1.5 rounded border border-slate-300 disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* High-Res Photo Inspection & Zoom Modal */}
      {activeInspectedPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Site Photo Inspection"
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-3 sm:p-6"
        >
          <div className="bg-white rounded-2xl max-w-5xl w-full max-h-[92vh] overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-900 text-white">
              <div className="text-sm font-bold truncate">
                {activeInspectedPhoto.caption || activeInspectedPhoto.fileName} (
                {inspectedIdx + 1}/{inspectedPhotos.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                  aria-label="Zoom out"
                  className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-bold inline-flex items-center gap-1"
                >
                  <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <span className="text-xs font-mono">{zoomLevel}x</span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
                  aria-label="Zoom in"
                  className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-bold inline-flex items-center gap-1"
                >
                  <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedMedia(
                      `/site-reports/projects/${projectId}/attachments/${activeInspectedPhoto.id}/file?download=1`,
                      activeInspectedPhoto.fileName
                    )
                  }
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('dsr.downloadOriginal')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectedPhotos([])}
                  aria-label="Close inspection dialog"
                  className="px-2.5 py-1.5 rounded bg-red-700 hover:bg-red-600 text-xs font-bold"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-3">
              <div className="lg:col-span-2 bg-slate-950 relative overflow-auto min-h-[320px] max-h-[65vh] flex items-center justify-center p-2">
                <div
                  style={{
                    transform: `scale(${zoomLevel})`,
                    transformOrigin: 'center center',
                    transition: 'transform 150ms ease',
                  }}
                  className="max-w-full max-h-full"
                >
                  <AuthenticatedImage
                    src={`/site-reports/projects/${projectId}/attachments/${activeInspectedPhoto.id}/file`}
                    alt={activeInspectedPhoto.caption || activeInspectedPhoto.fileName}
                    lazy={false}
                    className="max-h-[60vh] w-auto object-contain"
                  />
                </div>

                {inspectedPhotos.length > 1 && (
                  <div className="absolute bottom-3 inset-x-3 flex justify-between pointer-events-none">
                    <button
                      type="button"
                      disabled={inspectedIdx === 0}
                      onClick={() => setInspectedIdx((i) => Math.max(0, i - 1))}
                      aria-label="Previous photo"
                      className="pointer-events-auto p-2 rounded-full bg-slate-900/80 text-white disabled:opacity-30"
                    >
                      <ChevronLeft className="w-5 h-5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={inspectedIdx >= inspectedPhotos.length - 1}
                      onClick={() => setInspectedIdx((i) => Math.min(inspectedPhotos.length - 1, i + 1))}
                      aria-label="Next photo"
                      className="pointer-events-auto p-2 rounded-full bg-slate-900/80 text-white disabled:opacity-30"
                    >
                      <ChevronRight className="w-5 h-5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              <div className="p-4 space-y-3 border-t lg:border-t-0 lg:border-l border-slate-200 text-xs">
                <div className="space-y-1">
                  <div className="font-bold text-slate-900 text-sm">Archival Evidence Details</div>
                  <div>
                    <span className="text-slate-500">Report Date:</span>{' '}
                    <strong>
                      {String(activeInspectedPhoto.report?.reportDate || activeInspectedPhoto.createdAt).slice(0, 10)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Uploaded By:</span>{' '}
                    <strong>{activeInspectedPhoto.createdBy?.name || 'Site Engineer'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Timestamp:</span>{' '}
                    {new Date(activeInspectedPhoto.createdAt).toLocaleString()}
                  </div>
                  <div>
                    <span className="text-slate-500">File:</span> {activeInspectedPhoto.fileName} (
                    {(activeInspectedPhoto.sizeBytes / 1024).toFixed(0)} KB)
                  </div>
                  {activeInspectedPhoto.gpsLat !== null && activeInspectedPhoto.gpsLat !== undefined && (
                    <div>
                      <span className="text-slate-500">GPS:</span>{' '}
                      {Number(activeInspectedPhoto.gpsLat).toFixed(6)},{' '}
                      {Number(activeInspectedPhoto.gpsLng).toFixed(6)}
                    </div>
                  )}
                  {activeInspectedPhoto.checksumSha256 && (
                    <div className="font-mono text-[10px] text-slate-500 break-all">
                      SHA-256: {activeInspectedPhoto.checksumSha256.slice(0, 24)}...
                    </div>
                  )}
                </div>

                {can('dsr:write') && (
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <div className="font-bold text-slate-800">Update Documentation Tags</div>
                    <div>
                      <label htmlFor="insp-cap" className="block font-semibold text-slate-700 mb-1">
                        Description / Caption
                      </label>
                      <input
                        id="insp-cap"
                        value={editCaption}
                        onChange={(e) => setEditCaption(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                      />
                    </div>
                    <div>
                      <label htmlFor="insp-cat" className="block font-semibold text-slate-700 mb-1">
                        Category
                      </label>
                      <select
                        id="insp-cat"
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                      >
                        {PHOTO_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c.replace('_', ' ')}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="insp-boq" className="block font-semibold text-slate-700 mb-1">
                        Related BOQ Item
                      </label>
                      <select
                        id="insp-boq"
                        value={editBoqId}
                        onChange={(e) => setEditBoqId(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                      >
                        <option value="">None</option>
                        {boqItems.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.itemCode} — {b.description.slice(0, 35)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={savingMeta}
                      onClick={handleSaveAttachmentMeta}
                      className="px-3 py-1.5 rounded bg-slate-900 text-white font-bold"
                    >
                      {savingMeta ? 'Saving...' : 'Save Metadata'}
                    </button>
                  </div>
                )}

                {activeInspectedPhoto.measurementEvidence &&
                  activeInspectedPhoto.measurementEvidence.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 space-y-1">
                      <div className="font-bold text-slate-800">Linked Measurements</div>
                      {activeInspectedPhoto.measurementEvidence.map((ev) => (
                        <div key={ev.id} className="p-2 rounded bg-emerald-50 border border-emerald-200">
                          <div className="font-semibold">
                            {ev.measurement.boqItem?.itemCode}: {Number(ev.measurement.quantity)}{' '}
                            {ev.measurement.boqItem?.unit} ({ev.measurement.status})
                          </div>
                          {ev.annotation && <div className="text-slate-700">{ev.annotation}</div>}
                        </div>
                      ))}
                    </div>
                  )}

                {can('measurement:write') && (
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <p className="text-[11px] text-slate-600">
                      Use this photo as supporting visual evidence for BOQ/MB verification. Actual dimensions must still be recorded in the Measurement Book.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        const params = new URLSearchParams({
                          attachPhotoId: activeInspectedPhoto.id,
                          ...(activeInspectedPhoto.reportId ? { reportId: activeInspectedPhoto.reportId } : {}),
                          ...(activeInspectedPhoto.boqItemId ? { boqItemId: activeInspectedPhoto.boqItemId } : {}),
                        });
                        setInspectedPhotos([]);
                        navigate(`/projects/${projectId}/measurements?${params.toString()}`);
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold"
                    >
                      <Ruler className="w-4 h-4" aria-hidden="true" />
                      <span>{t('dsr.attachToMeasurement')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
