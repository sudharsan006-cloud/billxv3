import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  FolderPlus,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  Users,
  Building,
  Pencil,
  UserCheck,
  Phone,
  Mail,
  FileText,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { OrganizationSelector } from '../masters/organization/OrganizationSelector';
import { OrganizationAddressRecord } from '../masters/organization/organization.types';
import { PROJECTS_UPDATED_EVENT, ProjectSummary } from '../../types/project';

type ProjectItem = ProjectSummary;

const PROJECT_TYPES = [
  'ROADS',
  'BUILDINGS',
  'BRIDGES',
  'CULVERTS_DRAINAGE',
  'IRRIGATION_CANAL',
  'WATER_SUPPLY',
  'OTHER',
];

const PROJECT_STATUSES = ['PLANNED', 'ONGOING', 'ON_HOLD', 'COMPLETED', 'CANCELLED'];

const INITIAL_FORM = {
  code: '',
  name: '',
  projectType: 'ROADS',
  contractNumber: '',
  customerOrgAddressId: '',
  customerOrgLabel: '',
  ownerOrgAddressId: '',
  ownerOrgLabel: '',
  contractorOrgAddressId: '',
  contractorOrgLabel: '',
  location: '',
  clientName: '',
  projectLead: '',
  contactMobile: '',
  contactEmail: '',
  contractValue: '',
  plannedProfit: '',
  startDate: '',
  endDate: '',
  status: 'ONGOING',
  taxMode: 'INTRA_STATE',
  sgstPct: '9',
  cgstPct: '9',
  igstPct: '18',
  retentionPct: '5',
  retentionBase: 'GROSS',
  tdsPct: '2',
  labourCessPct: '1',
};

export function ProjectsPage() {
  const { t } = useTranslation();
  const { can, activeProjectId, setActiveProjectId } = useAuth();
  const navigate = useNavigate();
  const formSectionRef = useRef<HTMLElement | null>(null);

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [showAdvancedTax, setShowAdvancedTax] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saving, setSaving] = useState(false);
  const [projectContracts, setProjectContracts] = useState<
    Array<{
      id: string;
      contractNumber: string;
      contractType: string;
      contractValue: number;
      status: string;
      partyAddress?: { organizationName: string; organizationType: string } | null;
    }>
  >([]);
  const [subContractOrgId, setSubContractOrgId] = useState('');
  const [subContractOrgLabel, setSubContractOrgLabel] = useState('');
  const [subContractNumber, setSubContractNumber] = useState('');
  const [subContractValue, setSubContractValue] = useState('');
  const [contractMsg, setContractMsg] = useState('');

  useEffect(() => {
    if (!editingProjectId) {
      setProjectContracts([]);
      setContractMsg('');
      return;
    }
    api
      .get(`/projects/${editingProjectId}/contracts`)
      .then((res) => setProjectContracts(res.data?.data || []))
      .catch(() => setProjectContracts([]));
  }, [editingProjectId]);

  const handleAddSubcontract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProjectId || !subContractNumber.trim() || !subContractValue) return;
    setContractMsg('');
    try {
      await api.post(`/projects/${editingProjectId}/contracts`, {
        contractNumber: subContractNumber.trim(),
        contractType: 'SUBCONTRACT',
        contractValue: Number(subContractValue),
        partyAddressId: subContractOrgId || null,
      });
      setSubContractOrgId('');
      setSubContractOrgLabel('');
      setSubContractNumber('');
      setSubContractValue('');
      setContractMsg('Subcontract added cleanly.');
      const res = await api.get(`/projects/${editingProjectId}/contracts`);
      setProjectContracts(res.data?.data || []);
    } catch (err: unknown) {
      setContractMsg(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Failed to create contract.'
      );
    }
  };

  const [form, setForm] = useState(INITIAL_FORM);

  const loadProjects = () => {
    setLoading(true);
    api
      .get('/projects')
      .then((res) => {
        const list = res.data?.data || [];
        setProjects(list);
        if (!activeProjectId && list.length > 0) {
          setActiveProjectId(list[0].id);
        }
      })
      .catch(() => setProjects([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadProjects();
  }, []);

  const contractVal = Number(form.contractValue) || 0;
  const plannedProf = Number(form.plannedProfit) || 0;
  const computedBudget = Math.max(0, contractVal - plannedProf);

  const canCreate = can('project:create');
  const canUpdate = can('project:update');

  const openCreateForm = () => {
    setEditingProjectId(null);
    setForm(INITIAL_FORM);
    setShowAdvancedTax(false);
    setError('');
    setSuccess('');
    setShowForm((prev) => (editingProjectId ? true : !prev));
  };

  const startEditProject = (p: ProjectItem) => {
    if (!canUpdate) return;
    const cfg = p.billingConfig;
    setEditingProjectId(p.id);
    setActiveProjectId(p.id);
    setForm({
      code: p.code || '',
      name: p.name || '',
      projectType: p.projectType || 'ROADS',
      contractNumber: p.contractNumber ?? p.workOrderNumber ?? '',
      customerOrgAddressId:
        (p as unknown as { customerOrgAddressId?: string | null }).customerOrgAddressId || '',
      customerOrgLabel:
        (p as unknown as { customerOrgAddress?: { organizationName?: string } | null })
          .customerOrgAddress?.organizationName || '',
      ownerOrgAddressId:
        (p as unknown as { ownerOrgAddressId?: string | null }).ownerOrgAddressId || '',
      ownerOrgLabel:
        (p as unknown as { ownerOrgAddress?: { organizationName?: string } | null })
          .ownerOrgAddress?.organizationName || '',
      contractorOrgAddressId:
        (p as unknown as { contractorOrgAddressId?: string | null }).contractorOrgAddressId || '',
      contractorOrgLabel:
        (p as unknown as { contractorOrgAddress?: { organizationName?: string } | null })
          .contractorOrgAddress?.organizationName || '',
      location: p.location ?? '',
      clientName: p.clientName ?? '',
      projectLead: p.projectLead ?? '',
      contactMobile: p.contactMobile ?? '',
      contactEmail: p.contactEmail ?? '',
      contractValue: String(p.contractValue ?? ''),
      plannedProfit: String(p.plannedProfit ?? ''),
      startDate: p.startDate ? String(p.startDate).slice(0, 10) : '',
      endDate: p.endDate ? String(p.endDate).slice(0, 10) : '',
      status: p.status || 'ONGOING',
      taxMode: cfg?.taxMode || 'INTRA_STATE',
      sgstPct: cfg?.sgstPct !== undefined ? String(cfg.sgstPct) : '9',
      cgstPct: cfg?.cgstPct !== undefined ? String(cfg.cgstPct) : '9',
      igstPct: cfg?.igstPct !== undefined ? String(cfg.igstPct) : '18',
      retentionPct: cfg?.retentionPct !== undefined ? String(cfg.retentionPct) : '5',
      retentionBase: cfg?.retentionBase || 'GROSS',
      tdsPct: cfg?.tdsPct !== undefined ? String(cfg.tdsPct) : '2',
      labourCessPct: cfg?.labourCessPct !== undefined ? String(cfg.labourCessPct) : '1',
    });
    setError('');
    setSuccess('');
    setShowForm(true);
    setTimeout(() => {
      formSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }, 0);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingProjectId(null);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSaving(true);
    const payload = {
      code: form.code.trim(),
      name: form.name.trim(),
      projectType: form.projectType,
      contractNumber: form.contractNumber.trim() || null,
      customerOrgAddressId: form.customerOrgAddressId || null,
      ownerOrgAddressId: form.ownerOrgAddressId || null,
      contractorOrgAddressId: form.contractorOrgAddressId || null,
      location: form.location.trim() || null,
      clientName: form.clientName.trim() || null,
      projectLead: form.projectLead.trim() || null,
      contactMobile: form.contactMobile.trim() || null,
      contactEmail: form.contactEmail.trim() || null,
      contractValue: contractVal,
      plannedProfit: plannedProf,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      status: editingProjectId ? form.status : 'ONGOING',
      billingConfig: {
        taxMode: form.taxMode,
        sgstPct: Number(form.sgstPct),
        cgstPct: Number(form.cgstPct),
        igstPct: Number(form.igstPct),
        retentionPct: Number(form.retentionPct),
        retentionBase: form.retentionBase,
        tdsPct: Number(form.tdsPct),
        labourCessPct: Number(form.labourCessPct),
      },
    };

    try {
      if (editingProjectId) {
        await api.put(`/projects/${editingProjectId}`, payload);
        setSuccess(`Project "${payload.name}" updated cleanly.`);
        setShowForm(false);
        setEditingProjectId(null);
        setForm(INITIAL_FORM);
        window.dispatchEvent(new CustomEvent(PROJECTS_UPDATED_EVENT));
        loadProjects();
      } else {
        const res = await api.post('/projects', payload);
        const createdId = res.data?.data?.id;
        setShowForm(false);
        setForm(INITIAL_FORM);
        window.dispatchEvent(new CustomEvent(PROJECTS_UPDATED_EVENT));
        loadProjects();
        if (createdId) {
          setActiveProjectId(createdId);
          navigate(`/projects/${createdId}/boq`);
        }
      }
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          (editingProjectId ? 'Failed to update project' : 'Failed to create project')
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('projects.title')}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {projects.length} project{projects.length === 1 ? '' : 's'} accessible to your role
            {canUpdate && projects.length > 0 ? ' · Click any project card to edit its details' : ''}
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-sm"
          >
            <FolderPlus className="w-5 h-5" aria-hidden="true" />
            <span>{t('projects.newProject')}</span>
          </button>
        )}
      </div>

      {success && <FormAlert type="success" message={success} />}

      {/* Create / Edit Project Panel */}
      {showForm && (
        <section
          ref={formSectionRef}
          aria-label={editingProjectId ? t('projects.editProject') : t('projects.newProject')}
          className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-lg font-bold text-slate-900">
              {editingProjectId
                ? `${t('projects.editProject')} — ${form.code}`
                : t('projects.newProject')}
            </h2>
            {editingProjectId && (
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                Editing Existing Project
              </span>
            )}
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="p-code" className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.code')} *
                </label>
                <input
                  id="p-code"
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  placeholder="NH-45-PKG2"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div className="md:col-span-2">
                <label htmlFor="p-name" className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.name')} *
                </label>
                <input
                  id="p-name"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Four-Laning of Bypass Stretch"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label htmlFor="p-type" className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.type')}
                </label>
                <select
                  id="p-type"
                  value={form.projectType}
                  onChange={(e) => setForm({ ...form, projectType: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  {PROJECT_TYPES.map((pt) => (
                    <option key={pt} value={pt}>
                      {pt.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="p-contract-number" className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.contractNumber')}
                </label>
                <input
                  id="p-contract-number"
                  value={form.contractNumber}
                  onChange={(e) => setForm({ ...form, contractNumber: e.target.value })}
                  placeholder="CON/2026/001"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label htmlFor="p-client" className="block text-sm font-semibold text-slate-800 mb-1">
                  Client / Owner
                </label>
                <input
                  id="p-client"
                  value={form.clientName}
                  onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label htmlFor="p-loc" className="block text-sm font-semibold text-slate-800 mb-1">
                  Location
                </label>
                <input
                  id="p-loc"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-[#DCE3EB] bg-[#F8FAFC] grid grid-cols-1 md:grid-cols-3 gap-3">
              <OrganizationSelector
                label="Billing Customer (Organization Master)"
                placeholder="Select registered Customer..."
                filterTypes={['CUSTOMER']}
                valueId={form.customerOrgAddressId}
                selectedLabel={form.customerOrgLabel}
                onSelect={(org: OrganizationAddressRecord | null) => {
                  if (!org) {
                    setForm((prev) => ({
                      ...prev,
                      customerOrgAddressId: '',
                      customerOrgLabel: '',
                    }));
                    return;
                  }
                  setForm((prev) => ({
                    ...prev,
                    customerOrgAddressId: org.id,
                    customerOrgLabel: org.organizationName,
                    clientName: org.organizationName,
                    projectLead: prev.projectLead || org.contactPerson || '',
                    contactMobile: prev.contactMobile || org.mobileNumber || '',
                    contactEmail: prev.contactEmail || org.email || '',
                    ...(!editingProjectId && org.isRetention && org.retentionPct !== null
                      ? { retentionPct: String(org.retentionPct) }
                      : {}),
                    ...(!editingProjectId && org.isTds && org.tdsPct !== null
                      ? { tdsPct: String(org.tdsPct) }
                      : {}),
                  }));
                }}
              />

              <OrganizationSelector
                label="Project Owner / Authority"
                placeholder="Select registered Owner..."
                filterTypes={['OWNER']}
                valueId={form.ownerOrgAddressId}
                selectedLabel={form.ownerOrgLabel}
                onSelect={(org: OrganizationAddressRecord | null) => {
                  setForm((prev) => ({
                    ...prev,
                    ownerOrgAddressId: org?.id || '',
                    ownerOrgLabel: org?.organizationName || '',
                    clientName: prev.clientName || org?.organizationName || '',
                  }));
                }}
              />

              <OrganizationSelector
                label="Main Contractor"
                placeholder="Select registered Contractor..."
                filterTypes={['MAIN_CONTRACTOR']}
                valueId={form.contractorOrgAddressId}
                selectedLabel={form.contractorOrgLabel}
                onSelect={(org: OrganizationAddressRecord | null) => {
                  setForm((prev) => ({
                    ...prev,
                    contractorOrgAddressId: org?.id || '',
                    contractorOrgLabel: org?.organizationName || '',
                  }));
                }}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="p-lead" className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.projectLead')}
                </label>
                <input
                  id="p-lead"
                  value={form.projectLead}
                  onChange={(e) => setForm({ ...form, projectLead: e.target.value })}
                  placeholder="e.g. Er. Rajesh Kumar"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label htmlFor="p-mobile" className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.contactMobile')}
                </label>
                <input
                  id="p-mobile"
                  type="tel"
                  value={form.contactMobile}
                  onChange={(e) => setForm({ ...form, contactMobile: e.target.value })}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label htmlFor="p-email" className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.contactEmail')}
                </label>
                <input
                  id="p-email"
                  type="email"
                  value={form.contactEmail}
                  onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                  placeholder="lead@company.com"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="p-val" className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.contractValue')} *
                </label>
                <input
                  id="p-val"
                  type="number"
                  min="0"
                  required
                  value={form.contractValue}
                  onChange={(e) => setForm({ ...form, contractValue: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label htmlFor="p-prof" className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.plannedProfit')} *
                </label>
                <input
                  id="p-prof"
                  type="number"
                  min="0"
                  required
                  value={form.plannedProfit}
                  onChange={(e) => setForm({ ...form, plannedProfit: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <div className="block text-sm font-semibold text-slate-800 mb-1">
                  {t('projects.plannedBudget')}
                </div>
                <div className="px-3 py-2.5 rounded-lg border border-slate-200 bg-slate-50 font-bold text-emerald-800">
                  ₹{computedBudget.toLocaleString('en-IN')}
                </div>
              </div>
            </div>

            <div className={`grid grid-cols-1 ${editingProjectId ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-4`}>
              <div>
                <label htmlFor="p-start" className="block text-sm font-semibold text-slate-800 mb-1">
                  Start Date
                </label>
                <input
                  id="p-start"
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label htmlFor="p-end" className="block text-sm font-semibold text-slate-800 mb-1">
                  End Date
                </label>
                <input
                  id="p-end"
                  type="date"
                  value={form.endDate}
                  onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              {editingProjectId && (
                <div>
                  <label htmlFor="p-status" className="block text-sm font-semibold text-slate-800 mb-1">
                    {t('projects.status')}
                  </label>
                  <select
                    id="p-status"
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    {PROJECT_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Progressive Disclosure: Advanced Tax & Statutory Rules */}
            <div className="border border-slate-200 rounded-lg">
              <button
                type="button"
                onClick={() => setShowAdvancedTax((v) => !v)}
                className="w-full flex items-center justify-between px-4 py-3 text-sm font-semibold text-slate-800 bg-slate-50 rounded-lg"
              >
                <span>{t('projects.taxConfig')} (GST, Retention, TDS, Labour Cess)</span>
                {showAdvancedTax ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
              </button>

              {showAdvancedTax && (
                <div className="p-4 grid grid-cols-2 md:grid-cols-4 gap-3 border-t border-slate-200">
                  <div>
                    <label htmlFor="p-taxmode" className="block text-xs font-semibold text-slate-700 mb-1">Tax Mode</label>
                    <select
                      id="p-taxmode"
                      value={form.taxMode}
                      onChange={(e) => setForm({ ...form, taxMode: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      <option value="INTRA_STATE">Intra-State (SGST+CGST)</option>
                      <option value="INTER_STATE">Inter-State (IGST)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="p-sgst" className="block text-xs font-semibold text-slate-700 mb-1">SGST %</label>
                    <input
                      id="p-sgst"
                      type="number"
                      step="0.5"
                      value={form.sgstPct}
                      onChange={(e) => setForm({ ...form, sgstPct: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="p-cgst" className="block text-xs font-semibold text-slate-700 mb-1">CGST %</label>
                    <input
                      id="p-cgst"
                      type="number"
                      step="0.5"
                      value={form.cgstPct}
                      onChange={(e) => setForm({ ...form, cgstPct: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="p-igst" className="block text-xs font-semibold text-slate-700 mb-1">IGST %</label>
                    <input
                      id="p-igst"
                      type="number"
                      step="0.5"
                      value={form.igstPct}
                      onChange={(e) => setForm({ ...form, igstPct: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="p-ret" className="block text-xs font-semibold text-slate-700 mb-1">Retention %</label>
                    <input
                      id="p-ret"
                      type="number"
                      step="0.5"
                      value={form.retentionPct}
                      onChange={(e) => setForm({ ...form, retentionPct: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="p-retbase" className="block text-xs font-semibold text-slate-700 mb-1">Retention Base</label>
                    <select
                      id="p-retbase"
                      value={form.retentionBase}
                      onChange={(e) => setForm({ ...form, retentionBase: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      <option value="GROSS">Gross</option>
                      <option value="BASIC">Basic</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="p-tds" className="block text-xs font-semibold text-slate-700 mb-1">TDS %</label>
                    <input
                      id="p-tds"
                      type="number"
                      step="0.5"
                      value={form.tdsPct}
                      onChange={(e) => setForm({ ...form, tdsPct: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="p-cess" className="block text-xs font-semibold text-slate-700 mb-1">Labour Cess %</label>
                    <input
                      id="p-cess"
                      type="number"
                      step="0.5"
                      value={form.labourCessPct}
                      onChange={(e) => setForm({ ...form, labourCessPct: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                </div>
              )}
            </div>

            {error && <FormAlert type="error" message={error} />}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm"
              >
                {saving
                  ? t('app.loading')
                  : editingProjectId
                    ? 'Save Changes'
                    : t('app.save')}
              </button>
              <button
                type="button"
                onClick={closeForm}
                className="px-4 py-2.5 rounded-lg border border-slate-300 text-slate-800 font-semibold text-sm"
              >
                {t('app.cancel')}
              </button>
            </div>
          </form>

          {editingProjectId && (
            <div className="mt-5 pt-5 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#173451]">
                  Project Contracts &amp; Subcontractors ({projectContracts.length})
                </h3>
                {contractMsg && (
                  <span className="text-xs font-semibold text-emerald-700">{contractMsg}</span>
                )}
              </div>

              {projectContracts.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                  {projectContracts.map((c) => (
                    <div
                      key={c.id}
                      className="p-2.5 rounded-lg border border-[#DCE3EB] bg-[#F8FAFC] flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-mono font-bold text-[#173451]">{c.contractNumber}</div>
                        <div className="text-[#64748B]">
                          {c.partyAddress?.organizationName || c.contractType}
                        </div>
                      </div>
                      <div className="font-bold text-slate-900">
                        ₹{Number(c.contractValue).toLocaleString('en-IN')}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddSubcontract} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                <div className="md:col-span-5">
                  <OrganizationSelector
                    label="Sub Contractor / Party"
                    placeholder="Select Sub Contractor..."
                    filterTypes={['SUB_CONTRACTOR', 'MAIN_CONTRACTOR', 'CONSULTANT']}
                    valueId={subContractOrgId}
                    selectedLabel={subContractOrgLabel}
                    onSelect={(org) => {
                      setSubContractOrgId(org?.id || '');
                      setSubContractOrgLabel(org?.organizationName || '');
                    }}
                  />
                </div>
                <div className="md:col-span-3">
                  <label htmlFor="subc-num" className="block text-xs font-semibold text-slate-700 mb-1">
                    Subcontract No *
                  </label>
                  <input
                    id="subc-num"
                    required
                    value={subContractNumber}
                    onChange={(e) => setSubContractNumber(e.target.value)}
                    placeholder="SUB/2026/01"
                    className="w-full min-h-[42px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="subc-val" className="block text-xs font-semibold text-slate-700 mb-1">
                    Value (₹) *
                  </label>
                  <input
                    id="subc-val"
                    type="number"
                    min="1"
                    required
                    value={subContractValue}
                    onChange={(e) => setSubContractValue(e.target.value)}
                    placeholder="500000"
                    className="w-full min-h-[42px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    className="w-full min-h-[42px] px-3 py-1.5 rounded-lg bg-[#173451] text-white text-xs font-bold"
                  >
                    + Add Contract
                  </button>
                </div>
              </form>
            </div>
          )}
        </section>
      )}

      {/* Projects Grid */}
      {loading ? (
        <div className="p-8 text-center text-slate-600">{t('app.loading')}</div>
      ) : projects.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-10 text-center">
          <Building className="w-10 h-10 mx-auto text-slate-400 mb-3" aria-hidden="true" />
          <h2 className="text-lg font-bold text-slate-900">No Assigned Projects</h2>
          <p className="text-sm text-slate-600 mt-1">
            Create a project or ask an Administrator to assign you to an active project.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {projects.map((p) => {
            const isActive = activeProjectId === p.id;
            const isEditing = editingProjectId === p.id;
            const contractNo = p.contractNumber ?? p.workOrderNumber;
            const cardBodyContent = (
              <>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="font-mono text-xs font-bold px-2.5 py-1 rounded bg-slate-100 text-slate-800">
                    {p.code}
                  </span>
                  <StatusBadge
                    label={p.status}
                    tone={p.status === 'ONGOING' ? 'emerald' : 'amber'}
                  />
                </div>

                <h2 className="text-base font-bold text-slate-900 leading-snug">{p.name}</h2>
                <p className="text-xs text-slate-600 mt-1">
                  {p.projectType.replace('_', ' ')} {p.location ? `· ${p.location}` : ''}
                </p>

                {(contractNo || p.projectLead || p.contactMobile || p.contactEmail) && (
                  <div className="mt-2.5 space-y-1 text-xs text-slate-600">
                    {contractNo && (
                      <div className="flex items-center gap-1.5 font-mono text-slate-700">
                        <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span className="truncate">{contractNo}</span>
                      </div>
                    )}
                    {p.projectLead && (
                      <div className="flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span className="truncate font-medium text-slate-800">{p.projectLead}</span>
                      </div>
                    )}
                    {(p.contactMobile || p.contactEmail) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                        {p.contactMobile && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                            <span>{p.contactMobile}</span>
                          </span>
                        )}
                        {p.contactEmail && (
                          <span className="inline-flex items-center gap-1 truncate max-w-full">
                            <Mail className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                            <span className="truncate">{p.contactEmail}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <dl className="mt-4 grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-lg border border-slate-100">
                  <div>
                    <dt className="text-slate-600">Contract</dt>
                    <dd className="font-bold text-slate-900 text-sm">
                      ₹{p.contractValue.toLocaleString('en-IN')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-600">Received</dt>
                    <dd className="font-bold text-emerald-800 text-sm">
                      ₹{p.totalReceived.toLocaleString('en-IN')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-600">BOQ Items</dt>
                    <dd className="font-semibold text-slate-800">{p.counts.boqItems}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-600">RA Bills</dt>
                    <dd className="font-semibold text-slate-800">{p.counts.raBills}</dd>
                  </div>
                </dl>
              </>
            );

            return (
              <article
                key={p.id}
                className={`bg-white rounded-xl border p-5 flex flex-col justify-between transition-shadow ${
                  isEditing
                    ? 'border-amber-600 ring-2 ring-amber-300 shadow-md'
                    : isActive
                      ? 'border-amber-600 ring-2 ring-amber-200'
                      : 'border-slate-200'
                }`}
              >
                {canUpdate ? (
                  <button
                    type="button"
                    onClick={() => startEditProject(p)}
                    aria-label={`Edit details for ${p.name}`}
                    className="w-full text-left cursor-pointer rounded-lg hover:bg-amber-50/30 transition-colors p-0.5 -m-0.5"
                  >
                    {cardBodyContent}
                  </button>
                ) : (
                  <div>{cardBodyContent}</div>
                )}

                <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveProjectId(p.id);
                      navigate(`/projects/${p.id}/boq`);
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                  >
                    <span>Open Workspace</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>

                  {canUpdate && (
                    <button
                      type="button"
                      onClick={() => startEditProject(p)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                  )}

                  {can('project:members:manage') && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveProjectId(p.id);
                        navigate('/admin');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 text-slate-800 text-xs font-semibold hover:bg-slate-50"
                    >
                      <Users className="w-4 h-4" aria-hidden="true" />
                      <span>Team</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
