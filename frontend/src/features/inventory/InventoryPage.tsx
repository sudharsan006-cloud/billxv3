import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Package,
  Plus,
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  RotateCcw,
  LayoutDashboard,
  Database,
  BarChart3,
  Lock,
  WifiOff,
  Trash2,
  Truck,
  ArrowRightLeft,
  Boxes,
  ShoppingCart,
  History,
  Undo2,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatLoadError } from '../../api/errors';
import { useAuth } from '../../context/AuthContext';
import { FormAlert, StatusBadge } from '../../components/StatusBadge';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { HistoryModal } from '../../components/HistoryModal';
import { SearchableSelect } from '../../components/SearchableSelect';
import { queueOfflineMutation, refreshOfflineBootstrap } from '../../offline/syncService';
import { InventoryDashboardPanel } from './InventoryDashboardPanel';
import { MaterialsInPanel } from './MaterialsInPanel';
import { InventoryReportsPanel } from './InventoryReportsPanel';

interface MaterialRow {
  id: string;
  code: string;
  name: string;
  nameTa: string | null;
  category: string;
  unit: string;
  standardRate: number | null;
  defaultGstRate?: number;
  openingStock?: number;
  reorderLevel: number;
  currentStock: number;
  allocatedQty?: number;
  receivedQty?: number;
  consumedQty?: number;
  actualConsumedQty?: number;
  returnedQty?: number;
  purchaseReturnQty?: number;
  wastedQty: number;
  remainingQty?: number;
  deliveryDiscrepancyQty?: number;
  hasDiscrepancyAlert?: boolean;
  isCompanyPool?: boolean;
  avgUnitRate: number | null;
  issuedQty: number;
  wastePct: number;
  lowStock: boolean;
  mappedVendors?: Array<{ vendorId: string; name?: string; preferredRate?: number | null; isPreferred?: boolean }>;
  boqItem?: { id: string; itemCode: string; description: string } | null;
}

interface RequisitionRow {
  id: string;
  reqNumber: string;
  status: string;
  neededByDate?: string | null;
  notes?: string | null;
  items: Array<{ id: string; materialId: string; quantity: string | number; estimatedRate: string | number; material: { code: string; name: string; unit: string } }>;
}

interface DsrRef {
  id: string;
  reportDate: string;
  weather: string | null;
  status?: string;
  summaryEn?: string | null;
}

interface VendorRow {
  id: string;
  vendorCode?: string | null;
  name: string;
  supplierType?: string | null;
  gstNumber: string | null;
  phone: string | null;
  contactPerson: string | null;
}

interface WarehouseRow {
  id: string;
  code: string;
  name: string;
  locationType: string;
  projectId: string | null;
}

interface PoRow {
  id: string;
  poNumber: string;
  orderDate: string;
  expectedDate?: string | null;
  paymentTerms?: string | null;
  status: string;
  taxableAmount?: number | null;
  gstAmount?: number | null;
  totalAmount: string | number | null;
  vendor: { id: string; name: string };
  items: Array<{ id: string; materialId: string; orderedQty: string; unitRate: string | null; gstRate?: string; material: { code: string; name: string; unit: string } }>;
}

interface GrnRow {
  id: string;
  grnNumber: string;
  receivedDate: string;
  challanNo: string | null;
  vehicleNo: string | null;
  invoiceNumber?: string | null;
  totalAmount?: number | null;
  vendor: { name: string };
  po?: { poNumber: string } | null;
  items: Array<{ id: string; deliveredQty: string; acceptedQty: string; rejectedQty: string; qualityStatus: string; material: { code: string; name: string } }>;
}

interface LedgerRow {
  id: string;
  materialId?: string;
  movementType: string;
  quantityDelta: string;
  unitRate: string | null;
  totalCost: string | null;
  batchNo?: string | null;
  reason?: string | null;
  voucherNumber?: string | null;
  condition?: string | null;
  recipientName?: string | null;
  remarks: string | null;
  occurredAt: string;
  isReversed?: boolean;
  reversedTransactionId?: string | null;
  material: { code: string; name: string; unit: string };
  boqItem?: { itemCode: string } | null;
  report?: { id: string; reportDate: string } | null;
}

interface BoqRef {
  id: string;
  itemCode: string;
  description: string;
}

interface MaterialHistoryData {
  financialRedacted?: boolean;
  material: { code: string; name: string; unit: string; isCompanyPool?: boolean };
  summary?: {
    avgUnitRate?: number | null;
    totalIssuedCost?: number | null;
    totalWastedCost?: number | null;
  };
  ledger: Array<{
    id: string;
    movementType: string;
    quantityDelta: string | number;
    unitRate?: string | number | null;
    totalCost?: string | number | null;
    batchNo?: string | null;
    remarks: string | null;
    occurredAt: string;
    isReversed?: boolean;
  }>;
}

interface EquipmentMasterRow {
  id: string;
  assetCode: string;
  name: string;
  category?: string | null;
  brand?: string | null;
  model?: string | null;
  ownership: string;
  hourlyRate: number | null;
  currentMeterHours: number;
  status: string;
  isCompanyPool?: boolean;
  project?: { id: string; code: string; name: string } | null;
  currentWarehouse?: { id: string; code: string; name: string } | null;
  activeAllocation?: {
    id: string;
    projectId: string;
    assignedFrom: string;
    operatorName?: string | null;
    project?: { id: string; code: string; name: string };
  } | null;
}

interface PoolMaterialOption {
  id: string;
  code: string;
  name: string;
  unit: string;
  companyRemainingQty: number;
}

interface ProjectOption {
  id: string;
  code: string;
  name: string;
}

type InventoryTab =
  | 'dashboard'
  | 'materials'
  | 'machinery'
  | 'procurement'
  | 'movement'
  | 'allocation'
  | 'reports';
export function InventoryPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { t, i18n } = useTranslation();
  const { can, user } = useAuth();
  const financialRedacted = user?.role === 'STOREKEEPER' && !can('inventory:valuation:read');

  const [tab, setTab] = useState<InventoryTab>('materials');
  const [materials, setMaterials] = useState<MaterialRow[]>([]);
  const [masterMaterials, setMasterMaterials] = useState<MaterialRow[]>([]);
  const [vendors, setVendors] = useState<VendorRow[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [pos, setPos] = useState<PoRow[]>([]);
  const [grns, setGrns] = useState<GrnRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [boqItems, setBoqItems] = useState<BoqRef[]>([]);
  const [requisitions, setRequisitions] = useState<RequisitionRow[]>([]);
  const [dsrs, setDsrs] = useState<DsrRef[]>([]);
  const [equipment, setEquipment] = useState<EquipmentMasterRow[]>([]);
  const [poolMaterials, setPoolMaterials] = useState<PoolMaterialOption[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyData, setHistoryData] = useState<MaterialHistoryData | null>(null);
  const [undoReason, setUndoReason] = useState('');
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    tone?: 'amber' | 'red';
    withReason?: boolean;
    onConfirm: (reason?: string) => Promise<void>;
  }>({ open: false, title: '', message: '', onConfirm: async () => {} });

  const [machineryFilter, setMachineryFilter] = useState({
    ownership: 'ALL',
    status: 'ALL',
    search: '',
  });
  const [ledgerMatFilter, setLedgerMatFilter] = useState('');

  const [moveForm, setMoveForm] = useState({
    materialId: '',
    warehouseId: '',
    boqItemId: '',
    reportId: '',
    movementType: 'SITE_ISSUE',
    quantity: '',
    batchNo: '',
    voucherNumber: '',
    condition: 'GOOD',
    recipientName: '',
    remarks: '',
  });

  const [bulkMode, setBulkMode] = useState(false);
  const [bulkRows, setBulkRows] = useState<Array<{ key: string; materialId: string; movementType: string; quantity: string; boqItemId: string; remarks: string }>>([
    { key: '1', materialId: '', movementType: 'SITE_ISSUE', quantity: '', boqItemId: '', remarks: '' },
  ]);

  const [transferForm, setTransferForm] = useState({
    materialId: '',
    transferType: 'PROJECT_TO_WAREHOUSE' as 'PROJECT_TO_WAREHOUSE' | 'PROJECT_TO_PROJECT',
    toProjectId: '',
    destinationWarehouseId: '',
    quantity: '',
    voucherNumber: '',
    condition: 'GOOD',
    remarks: '',
  });

  const [allocForm, setAllocForm] = useState({
    materialId: '',
    sourceWarehouseId: '',
    quantity: '',
    voucherNumber: '',
    remarks: '',
  });

  const [machAllocForm, setMachAllocForm] = useState({
    equipmentId: '',
    assignedFrom: new Date().toISOString().slice(0, 10),
    assignedTo: '',
    operatorName: '',
    startMeterReading: '',
  });

  const [reqForm, setReqForm] = useState({
    reqNumber: `REQ-${String(Math.floor(Math.random() * 900) + 100)}`,
    materialId: '',
    quantity: '',
    estimatedRate: '0',
    neededByDate: '',
    notes: '',
  });

  const [poForm, setPoForm] = useState({
    poNumber: `PO-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900) + 100)}`,
    vendorId: '',
    requisitionId: '',
    warehouseId: '',
    taxMode: 'INTRA_STATE' as 'INTRA_STATE' | 'INTER_STATE',
    orderDate: new Date().toISOString().slice(0, 10),
    expectedDate: '',
    paymentTerms: 'Net 30 Days',
    items: [{ key: 'po-1', materialId: '', orderedQty: '', unitRate: '', gstRate: '18' }],
  });

  const [purRetForm, setPurRetForm] = useState({
    vendorId: '',
    materialId: '',
    warehouseId: '',
    quantity: '',
    voucherNumber: `PRET-${String(Math.floor(Math.random() * 900) + 100)}`,
    reasonCode: 'DAMAGED_ON_RECEIPT',
    remarks: '',
  });

  const [reconcileForm, setReconcileForm] = useState({
    materialId: '',
    warehouseId: '',
    physicalCount: '',
    reasonCode: 'PHYSICAL_COUNT',
    remarks: '',
  });

  const loadAll = async () => {
    if (!projectId) return;
    const [mRes, mmRes, vRes, mvRes, whRes, pRes, gRes, lRes, bRes, rRes, dRes, eqMasterRes, eqFleetRes, poolMatRes, projRes] =
      await Promise.allSettled([
        api.get(`/inventory/projects/${projectId}/materials`),
        api.get('/inventory/masters/materials', { params: { projectId, activeOnly: true, limit: 100 } }),
        api.get(`/inventory/projects/${projectId}/vendors`),
        api.get('/inventory/masters/vendors', { params: { activeOnly: true, limit: 100 } }),
        api.get('/inventory/masters/warehouses', { params: { activeOnly: true } }),
        api.get(`/inventory/projects/${projectId}/purchase-orders`),
        api.get(`/inventory/projects/${projectId}/grns`),
        api.get(`/inventory/projects/${projectId}/ledger`),
        api.get(`/boq/projects/${projectId}/items`),
        api.get(`/inventory/projects/${projectId}/requisitions`),
        api.get(`/site-reports/projects/${projectId}`),
        api.get('/inventory/masters/equipment', { params: { projectId, limit: 100 } }),
        api.get(`/fleet/projects/${projectId}/equipment`),
        api.get('/pool/materials'),
        api.get('/projects'),
      ]);

    const mats: MaterialRow[] = mRes.status === 'fulfilled' ? mRes.value.data?.data || [] : [];
    const mCatalog: MaterialRow[] = mmRes.status === 'fulfilled' && Array.isArray(mmRes.value.data?.data) ? mmRes.value.data.data : mats;
    const masterVens: VendorRow[] = mvRes.status === 'fulfilled' && Array.isArray(mvRes.value.data?.data) ? mvRes.value.data.data : [];
    const projVens: VendorRow[] = vRes.status === 'fulfilled' && Array.isArray(vRes.value.data?.data) ? vRes.value.data.data : [];
    const vens = masterVens.length > 0 ? masterVens : projVens;

    const eqM: EquipmentMasterRow[] = eqMasterRes.status === 'fulfilled' && Array.isArray(eqMasterRes.value.data?.data) ? eqMasterRes.value.data.data : [];
    const eqF: EquipmentMasterRow[] = eqFleetRes.status === 'fulfilled' && Array.isArray(eqFleetRes.value.data?.data) ? eqFleetRes.value.data.data : [];
    const combinedEq = eqM.length > 0 ? eqM : eqF;

    setMaterials(mats);
    setMasterMaterials(mCatalog.length > 0 ? mCatalog : mats);
    setVendors(vens);
    setWarehouses(whRes.status === 'fulfilled' && Array.isArray(whRes.value.data?.data) ? whRes.value.data.data : []);
    setPos(pRes.status === 'fulfilled' && Array.isArray(pRes.value.data?.data) ? pRes.value.data.data : []);
    setGrns(gRes.status === 'fulfilled' && Array.isArray(gRes.value.data?.data) ? gRes.value.data.data : []);
    setLedger(lRes.status === 'fulfilled' && Array.isArray(lRes.value.data?.data) ? lRes.value.data.data : []);
    setBoqItems(bRes.status === 'fulfilled' && Array.isArray(bRes.value.data?.data) ? bRes.value.data.data : []);
    setRequisitions(rRes.status === 'fulfilled' && Array.isArray(rRes.value.data?.data) ? rRes.value.data.data : []);
    setDsrs(dRes.status === 'fulfilled' && Array.isArray(dRes.value.data?.data) ? dRes.value.data.data : []);
    setEquipment(combinedEq);
    setPoolMaterials(poolMatRes.status === 'fulfilled' && Array.isArray(poolMatRes.value.data?.data) ? poolMatRes.value.data.data : []);
    setProjects(projRes.status === 'fulfilled' && Array.isArray(projRes.value.data?.data) ? projRes.value.data.data : []);

    const sourceMats = mCatalog.length > 0 ? mCatalog : mats;
    if (mats.length > 0) {
      setMoveForm((f) => (mats.some((m) => m.id === f.materialId) ? f : { ...f, materialId: mats[0].id }));
      setReconcileForm((f) => (mats.some((m) => m.id === f.materialId) ? f : { ...f, materialId: mats[0].id }));
      setTransferForm((f) => (mats.some((m) => m.id === f.materialId) ? f : { ...f, materialId: mats[0].id }));
    }
    if (sourceMats.length > 0) {
      setReqForm((f) =>
        sourceMats.some((m) => m.id === f.materialId)
          ? f
          : { ...f, materialId: sourceMats[0].id, estimatedRate: String(sourceMats[0].standardRate ?? 0) }
      );
      setPoForm((f) => ({
        ...f,
        items: f.items.map((it, idx) =>
          idx === 0 && !it.materialId
            ? {
                ...it,
                materialId: sourceMats[0].id,
                unitRate: String(sourceMats[0].standardRate ?? 0),
                gstRate: String(sourceMats[0].defaultGstRate ?? 18),
              }
            : it
        ),
      }));
    }
    if (vens.length > 0 && !poForm.vendorId) {
      setPoForm((f) => ({ ...f, vendorId: vens[0].id }));
    }
  };

  useEffect(() => {
    let active = true;
    setError('');
    setSuccess('');
    loadAll().catch((err: unknown) => {
      if (active) setError(formatLoadError(err, 'Failed to load inventory data.'));
    });
    return () => {
      active = false;
    };
  }, [projectId]);

  const handleMovementSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    const payload = {
      materialId: moveForm.materialId,
      warehouseId: moveForm.warehouseId || null,
      boqItemId: moveForm.boqItemId || null,
      reportId: moveForm.reportId || null,
      movementType: moveForm.movementType,
      quantity: Number(moveForm.quantity),
      batchNo: moveForm.batchNo || null,
      voucherNumber: moveForm.voucherNumber || null,
      condition: moveForm.condition || null,
      recipientName: moveForm.recipientName || null,
      remarks: moveForm.remarks || null,
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await queueOfflineMutation(projectId, 'STOCK_MOVEMENT', payload);
      setSuccess('Offline detected: stock movement queued cleanly in Dexie for sync.');
      setMoveForm((f) => ({ ...f, quantity: '', batchNo: '', remarks: '' }));
      return;
    }

    const mat = materials.find((m) => m.id === moveForm.materialId);
    setConfirmState({
      open: true,
      title: t('inventory.confirmMovementTitle'),
      message: `Record ${moveForm.movementType} of ${moveForm.quantity} ${mat?.unit || ''} (${mat?.code || ''}) on this project?`,
      tone: 'amber',
      onConfirm: async () => {
        setError('');
        setSuccess('');
        try {
          await api.post(`/inventory/projects/${projectId}/stock-movement`, payload);
          setSuccess('Stock movement recorded in immutable ledger.');
          setMoveForm((f) => ({ ...f, quantity: '', batchNo: '', remarks: '', voucherNumber: '' }));
          await loadAll();
        } catch (err: unknown) {
          setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Stock update failed.');
        } finally {
          setConfirmState((s) => ({ ...s, open: false }));
        }
      },
    });
  };

  const requestReverseLedger = (txId: string) => {
    setUndoReason('');
    setConfirmState({
      open: true,
      title: t('inventory.confirmUndoTitle'),
      message: t('inventory.confirmUndoMessage'),
      tone: 'red',
      withReason: true,
      onConfirm: async (reason) => {
        setError('');
        setSuccess('');
        try {
          await api.post(`/pool/transactions/${txId}/reverse`, reason ? { reason } : undefined);
          setSuccess('Transaction reversed atomically via compensating REVERSAL ledger entry.');
          await loadAll();
        } catch (err: unknown) {
          setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Undo reversal failed.');
        } finally {
          setConfirmState((s) => ({ ...s, open: false }));
        }
      },
    });
  };

  const handleQuickSiteReceipt = async (mat: MaterialRow) => {
    if (!projectId) return;
    const pendingQty = mat.deliveryDiscrepancyQty && mat.deliveryDiscrepancyQty > 0 ? mat.deliveryDiscrepancyQty : 0;
    if (pendingQty <= 0) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/inventory/projects/${projectId}/stock-movement`, {
        materialId: mat.id,
        movementType: 'SITE_RECEIPT',
        quantity: pendingQty,
        remarks: `Site receipt confirmation for ${mat.code} allocated delivery`,
      });
      setSuccess(`Confirmed site receipt of ${pendingQty} ${mat.unit} for ${mat.code}.`);
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Site receipt confirmation failed.');
    }
  };

  const handleQueueOfflineMovement = async () => {
    if (!projectId || !moveForm.materialId || !(Number(moveForm.quantity) > 0)) {
      setError('Select material and valid quantity before queuing offline.');
      return;
    }
    await queueOfflineMutation(projectId, 'STOCK_MOVEMENT', {
      materialId: moveForm.materialId,
      warehouseId: moveForm.warehouseId || null,
      boqItemId: moveForm.boqItemId || null,
      reportId: moveForm.reportId || null,
      movementType: moveForm.movementType,
      quantity: Number(moveForm.quantity),
      batchNo: moveForm.batchNo || null,
      voucherNumber: moveForm.voucherNumber || null,
      condition: moveForm.condition || null,
      recipientName: moveForm.recipientName || null,
      remarks: moveForm.remarks || null,
    });
    setSuccess('Saved in Pending Offline Sync queue. It will validate against server stock on reconnect.');
    setMoveForm((f) => ({ ...f, quantity: '', batchNo: '', remarks: '' }));
  };

  const handleBulkMovements = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    const valid = bulkRows.filter((r) => r.materialId && Number(r.quantity) > 0);
    if (valid.length === 0) {
      setError('Add at least one valid bulk movement row.');
      return;
    }
    try {
      await api.post(`/inventory/projects/${projectId}/stock-movements/bulk`, {
        reportId: moveForm.reportId || null,
        items: valid.map((v) => ({
          materialId: v.materialId,
          movementType: v.movementType,
          quantity: Number(v.quantity),
          boqItemId: v.boqItemId || null,
          remarks: v.remarks || null,
        })),
      });
      setSuccess(`Posted ${valid.length} bulk stock movement line(s) atomically.`);
      setBulkRows([{ key: String(Date.now()), materialId: materials[0]?.id || '', movementType: 'SITE_ISSUE', quantity: '', boqItemId: '', remarks: '' }]);
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Bulk movement submission failed.');
    }
  };

  const handleCacheOffline = async () => {
    if (!projectId) return;
    try {
      await refreshOfflineBootstrap(projectId);
      setSuccess('Project & pool inventory masters cached in IndexedDB for offline access.');
    } catch {
      setError('Unable to refresh offline cache while disconnected.');
    }
  };

  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      const res = await api.post(`/inventory/projects/${projectId}/reconcile`, {
        materialId: reconcileForm.materialId,
        warehouseId: reconcileForm.warehouseId || null,
        physicalCount: Number(reconcileForm.physicalCount),
        reasonCode: reconcileForm.reasonCode || null,
        remarks: reconcileForm.remarks || null,
      });
      setSuccess(`Reconciliation saved (variance: ${res.data?.variance ?? 0}).`);
      setReconcileForm((f) => ({ ...f, physicalCount: '', remarks: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Reconciliation failed.');
    }
  };

  const handleProjectTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.post('/pool/materials/transfer', {
        transferType: transferForm.transferType,
        materialId: transferForm.materialId,
        fromProjectId: projectId,
        toProjectId: transferForm.transferType === 'PROJECT_TO_PROJECT' ? transferForm.toProjectId : null,
        destinationWarehouseId: transferForm.transferType === 'PROJECT_TO_WAREHOUSE' ? transferForm.destinationWarehouseId || null : null,
        quantity: Number(transferForm.quantity),
        voucherNumber: transferForm.voucherNumber || null,
        condition: transferForm.condition,
        remarks: transferForm.remarks || null,
      });
      setSuccess('Project material transfer posted cleanly to dual-sided ledger.');
      setTransferForm((f) => ({ ...f, quantity: '', remarks: '', voucherNumber: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Material transfer failed.');
    }
  };

  const handleAllocateFromPool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.post('/pool/materials/bulk-allocate', {
        projectId,
        sourceWarehouseId: allocForm.sourceWarehouseId || null,
        voucherNumber: allocForm.voucherNumber || null,
        remarks: allocForm.remarks || null,
        items: [
          {
            materialId: allocForm.materialId,
            quantity: Number(allocForm.quantity),
            remarks: allocForm.remarks || null,
          },
        ],
      });
      setSuccess('Allocated materials from Central Warehouse to project.');
      setAllocForm((f) => ({ ...f, quantity: '', remarks: '', voucherNumber: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Project allocation failed.');
    }
  };

  const handleAssignMachineryToProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !machAllocForm.equipmentId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/pool/equipment/${machAllocForm.equipmentId}/allocate`, {
        projectId,
        assignedFrom: machAllocForm.assignedFrom,
        assignedTo: machAllocForm.assignedTo || null,
        operatorName: machAllocForm.operatorName || null,
        startMeterReading: machAllocForm.startMeterReading ? Number(machAllocForm.startMeterReading) : undefined,
      });
      setSuccess('Central machinery assigned to this project.');
      setMachAllocForm((f) => ({ ...f, equipmentId: '', operatorName: '', startMeterReading: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Machinery allocation failed.');
    }
  };

  const handleCreateRequisition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.post(`/inventory/projects/${projectId}/requisitions`, {
        reqNumber: reqForm.reqNumber,
        neededByDate: reqForm.neededByDate || null,
        notes: reqForm.notes || null,
        items: [
          {
            materialId: reqForm.materialId,
            quantity: Number(reqForm.quantity),
            estimatedRate: Number(reqForm.estimatedRate) || 0,
          },
        ],
      });
      setSuccess('Material requisition raised.');
      setReqForm((f) => ({ ...f, reqNumber: `REQ-${String(Math.floor(Math.random() * 900) + 100)}`, quantity: '', notes: '' }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Requisition creation failed.');
    }
  };

  const handleRequisitionStatus = async (reqId: string, status: 'APPROVED' | 'REJECTED') => {
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.patch(`/inventory/projects/${projectId}/requisitions/${reqId}/status`, { status });
      setSuccess(`Requisition marked ${status}.`);
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Status transition blocked.');
    }
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    if (!poForm.vendorId) {
      setError('Select a Supplier before issuing a Purchase Order.');
      return;
    }
    const validItems = poForm.items.filter((i) => i.materialId && Number(i.orderedQty) > 0);
    if (validItems.length === 0) {
      setError('Add at least one PO line item with ordered quantity > 0.');
      return;
    }
    try {
      await api.post(`/inventory/projects/${projectId}/purchase-orders`, {
        poNumber: poForm.poNumber,
        vendorId: poForm.vendorId,
        requisitionId: poForm.requisitionId || null,
        warehouseId: poForm.warehouseId || null,
        taxMode: poForm.taxMode,
        orderDate: poForm.orderDate,
        expectedDate: poForm.expectedDate || null,
        paymentTerms: poForm.paymentTerms || null,
        items: validItems.map((i) => ({
          materialId: i.materialId,
          orderedQty: Number(i.orderedQty),
          unitRate: Number(i.unitRate) || 0,
          gstRate: Number(i.gstRate) || 0,
        })),
      });
      setSuccess('Purchase Order issued with GST snapshot.');
      setPoForm((f) => ({
        ...f,
        poNumber: `PO-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900) + 100)}`,
        requisitionId: '',
        expectedDate: '',
        items: [{ key: `po-${Date.now()}`, materialId: '', orderedQty: '', unitRate: '', gstRate: '18' }],
      }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'PO creation failed.');
    }
  };

  const handleCancelPo = async (poId: string) => {
    if (!projectId) return;
    setError('');
    setSuccess('');
    try {
      await api.patch(`/inventory/projects/${projectId}/purchase-orders/${poId}/cancel`);
      setSuccess('Purchase Order cancelled cleanly.');
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to cancel PO.');
    }
  };

  const handlePurchaseReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError('');
    setSuccess('');
    if (!purRetForm.vendorId || !purRetForm.materialId || !(Number(purRetForm.quantity) > 0)) {
      setError('Select Supplier, Material, and valid return quantity.');
      return;
    }
    try {
      await api.post(`/inventory/projects/${projectId}/purchase-returns`, {
        vendorId: purRetForm.vendorId,
        materialId: purRetForm.materialId,
        warehouseId: purRetForm.warehouseId || null,
        quantity: Number(purRetForm.quantity),
        voucherNumber: purRetForm.voucherNumber || null,
        reasonCode: purRetForm.reasonCode,
        remarks: purRetForm.remarks || null,
      });
      setSuccess('Purchase Return to Supplier posted to immutable stock ledger.');
      setPurRetForm((f) => ({
        ...f,
        quantity: '',
        voucherNumber: `PRET-${String(Math.floor(Math.random() * 900) + 100)}`,
        remarks: '',
      }));
      await loadAll();
    } catch (err: unknown) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Purchase return failed.');
    }
  };

  const openMaterialHistory = async (materialId: string) => {
    if (!projectId) return;
    setError('');
    try {
      const res = await api.get(`/inventory/projects/${projectId}/materials/${materialId}/history`);
      const payload = res.data?.data
        ? { ...res.data.data, financialRedacted: Boolean(res.data?.financialRedacted) }
        : null;
      setHistoryData(payload);
      setHistoryOpen(true);
    } catch {
      setError('Failed to load material movement history.');
    }
  };

  const lowCount = materials.filter((m) => m.lowStock).length;
  const poTotals = poForm.items.reduce(
    (acc, it) => {
      const q = Number(it.orderedQty) || 0;
      const r = Number(it.unitRate) || 0;
      const g = Number(it.gstRate) || 0;
      const taxable = q * r;
      const gst = (taxable * g) / 100;
      return {
        taxable: acc.taxable + taxable,
        gst: acc.gst + gst,
        total: acc.total + taxable + gst,
      };
    },
    { taxable: 0, gst: 0, total: 0 }
  );

  const filteredEquipment = equipment.filter((eq) => {
    if (machineryFilter.ownership !== 'ALL' && eq.ownership !== machineryFilter.ownership) return false;
    if (machineryFilter.status !== 'ALL' && eq.status !== machineryFilter.status) return false;
    if (machineryFilter.search.trim()) {
      const s = machineryFilter.search.toLowerCase();
      if (
        !eq.assetCode.toLowerCase().includes(s) &&
        !eq.name.toLowerCase().includes(s) &&
        !(eq.category || '').toLowerCase().includes(s)
      ) {
        return false;
      }
    }
    return true;
  });

  const filteredLedger = ledgerMatFilter
    ? ledger.filter((l) => l.materialId === ledgerMatFilter || l.material.code === ledgerMatFilter)
    : ledger;

  const canRaiseRequisition =
    can('inventory:req_po') || can('inventory:grn_issue') || can('inventory:manage');
  const canApproveRequisition = can('inventory:approve') || can('inventory:req_po');

  const tabs: Array<{ key: InventoryTab; label: string; icon: React.ReactNode }> = [
    { key: 'dashboard', label: t('inventory.dashboardTab'), icon: <LayoutDashboard className="w-4 h-4" aria-hidden="true" /> },
    { key: 'materials', label: t('inventory.materialsInventoryTab'), icon: <Boxes className="w-4 h-4" aria-hidden="true" /> },
    { key: 'machinery', label: t('inventory.machineryInventoryTab'), icon: <Truck className="w-4 h-4" aria-hidden="true" /> },
    { key: 'procurement', label: t('inventory.procurementTab'), icon: <ShoppingCart className="w-4 h-4" aria-hidden="true" /> },
    { key: 'movement', label: t('inventory.stockMovementTab'), icon: <ArrowRightLeft className="w-4 h-4" aria-hidden="true" /> },
    { key: 'allocation', label: t('inventory.projectAllocationTab'), icon: <Package className="w-4 h-4" aria-hidden="true" /> },
    { key: 'reports', label: t('inventory.reportsTab'), icon: <BarChart3 className="w-4 h-4" aria-hidden="true" /> },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('inventory.title')}</h1>
          <p className="text-sm text-slate-600">{t('inventory.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {lowCount > 0 && (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
              <span>{lowCount} Low Stock Alerts</span>
            </div>
          )}
          {(can('master:read') || can('inventory:req_po')) && (
            <Link
              to="/masters"
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
            >
              <Database className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
              <span>{t('nav.masterData')}</span>
            </Link>
          )}
          <button
            type="button"
            onClick={handleCacheOffline}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
          >
            <WifiOff className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
            <span>Sync Offline Cache</span>
          </button>
        </div>
      </div>

      {financialRedacted && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900">
          <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('inventory.redactedNotice')}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold ${tab === item.key ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50'}`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {error && <FormAlert type="error" message={error} />}
      {success && <FormAlert type="success" message={success} />}

      {/* 1. INVENTORY DASHBOARD */}
      {tab === 'dashboard' && <InventoryDashboardPanel fixedProjectId={projectId} />}

      {/* 2. MATERIALS INVENTORY */}
      {tab === 'materials' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-700">
                    <th className="p-3">Code</th>
                    <th className="p-3">Material</th>
                    <th className="p-3 text-right">Opening</th>
                    <th className="p-3 text-right">{t('inventory.allocated')}</th>
                    <th className="p-3 text-right">{t('inventory.received')}</th>
                    <th className="p-3 text-right">Issued</th>
                    <th className="p-3 text-right">{t('inventory.returned')}</th>
                    <th className="p-3 text-right">{t('inventory.consumed')}</th>
                    <th className="p-3 text-right">{t('inventory.wasted')}</th>
                    <th className="p-3 text-right">Available</th>
                    <th className="p-3 text-right">Reorder</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">History &amp; Ledger</th>
                  </tr>
                </thead>
                <tbody>
                  {materials.map((m) => {
                    const remaining = m.remainingQty ?? m.currentStock;
                    const consumed = m.actualConsumedQty ?? m.consumedQty ?? m.issuedQty ?? 0;
                    const issued = m.issuedQty ?? 0;
                    const received = m.receivedQty ?? 0;
                    const allocated = m.allocatedQty ?? 0;
                    const returned = m.returnedQty ?? 0;
                    const opening = m.openingStock ?? 0;
                    return (
                      <tr key={m.id} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="p-3 font-mono text-xs font-bold whitespace-nowrap">{m.code}</td>
                        <td className="p-3">
                          <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                            <span>{i18n.language === 'ta' && m.nameTa ? m.nameTa : m.name}</span>
                            {m.isCompanyPool && <StatusBadge label="POOL" tone="blue" />}
                          </div>
                          <div className="text-xs text-slate-500">
                            {m.category} {m.boqItem ? `· BOQ ${m.boqItem.itemCode}` : ''} ·{' '}
                            {financialRedacted || (m.avgUnitRate === null && m.standardRate === null)
                              ? 'Rate REDACTED'
                              : `₹${m.avgUnitRate || m.standardRate}/${m.unit}`}
                          </div>
                        </td>
                        <td className="p-3 text-right font-mono">{opening}</td>
                        <td className="p-3 text-right font-mono">{allocated}</td>
                        <td className="p-3 text-right font-mono">{received}</td>
                        <td className="p-3 text-right font-mono">{issued}</td>
                        <td className="p-3 text-right font-mono">{returned}</td>
                        <td className="p-3 text-right font-mono">{consumed}</td>
                        <td className="p-3 text-right font-mono">{m.wastedQty ?? 0}</td>
                        <td className="p-3 text-right font-bold whitespace-nowrap">
                          {remaining} {m.unit}
                        </td>
                        <td className="p-3 text-right font-mono text-slate-600">{m.reorderLevel}</td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1">
                            <StatusBadge label={m.lowStock ? 'LOW STOCK' : 'OK'} tone={m.lowStock ? 'red' : 'emerald'} />
                            {m.hasDiscrepancyAlert && (
                              <StatusBadge
                                label={`Discrepancy: ${m.deliveryDiscrepancyQty}`}
                                tone="amber"
                              />
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => openMaterialHistory(m.id)}
                              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap"
                            >
                              <History className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('inventory.history')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setLedgerMatFilter(m.id);
                                setTab('movement');
                              }}
                              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 whitespace-nowrap"
                            >
                              <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Ledger</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {materials.length === 0 && (
                    <tr>
                      <td colSpan={13} className="p-6 text-center text-slate-500">
                        No project stock movements recorded yet. Register items in Master Data or receive via Procurement.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. MACHINERY INVENTORY */}
      {tab === 'machinery' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
              <div>
                <label htmlFor="mach-own" className="block text-xs font-semibold text-slate-700 mb-1">Ownership</label>
                <select
                  id="mach-own"
                  value={machineryFilter.ownership}
                  onChange={(e) => setMachineryFilter((f) => ({ ...f, ownership: e.target.value }))}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="ALL">All Ownership</option>
                  <option value="OWNED">Company Owned</option>
                  <option value="RENTED">Rented / Hired</option>
                </select>
              </div>
              <div>
                <label htmlFor="mach-st" className="block text-xs font-semibold text-slate-700 mb-1">Availability Status</label>
                <select
                  id="mach-st"
                  value={machineryFilter.status}
                  onChange={(e) => setMachineryFilter((f) => ({ ...f, status: e.target.value }))}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="ACTIVE">Available / Active</option>
                  <option value="ALLOCATED">Allocated</option>
                  <option value="MAINTENANCE">Under Maintenance</option>
                </select>
              </div>
              <div>
                <label htmlFor="mach-q" className="block text-xs font-semibold text-slate-700 mb-1">Search Machinery</label>
                <input
                  id="mach-q"
                  value={machineryFilter.search}
                  onChange={(e) => setMachineryFilter((f) => ({ ...f, search: e.target.value }))}
                  placeholder="Asset code, name, category..."
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <Link
              to={`/projects/${projectId}/fleet`}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold"
            >
              <Truck className="w-4 h-4" aria-hidden="true" />
              <span>Open Fleet Operations</span>
            </Link>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                    <th className="p-3">Asset Code</th>
                    <th className="p-3">Machinery</th>
                    <th className="p-3">Ownership</th>
                    <th className="p-3">Current Location / Project</th>
                    <th className="p-3 text-right">Meter Reading</th>
                    <th className="p-3 text-right">Hourly Rate</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEquipment.map((eq) => (
                    <tr key={eq.id} className="border-b border-slate-100">
                      <td className="p-3 font-mono text-xs font-bold">{eq.assetCode}</td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-900">{eq.name}</div>
                        <div className="text-xs text-slate-500">
                          {[eq.category, eq.brand, eq.model].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="p-3">
                        <StatusBadge label={eq.ownership} tone={eq.ownership === 'OWNED' ? 'blue' : 'amber'} />
                      </td>
                      <td className="p-3 text-xs">
                        {eq.activeAllocation?.project
                          ? `${eq.activeAllocation.project.code} — ${eq.activeAllocation.project.name}`
                          : eq.project
                            ? `${eq.project.code} — ${eq.project.name}`
                            : eq.currentWarehouse?.name || 'Central Yard'}
                      </td>
                      <td className="p-3 text-right font-mono">{Number(eq.currentMeterHours ?? 0).toFixed(1)} h</td>
                      <td className="p-3 text-right font-mono">
                        {financialRedacted || eq.hourlyRate === null ? 'REDACTED' : `₹${Number(eq.hourlyRate).toLocaleString('en-IN')}`}
                      </td>
                      <td className="p-3">
                        <StatusBadge
                          label={eq.status}
                          tone={eq.status === 'MAINTENANCE' ? 'red' : eq.activeAllocation ? 'amber' : 'emerald'}
                        />
                      </td>
                    </tr>
                  ))}
                  {filteredEquipment.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-slate-500">
                        No machinery assets assigned to this project or matching current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 4. PROCUREMENT */}
      {tab === 'procurement' && (
        <div className="space-y-6">
          {/* Purchase Requisitions */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Material Requisitions (PR Approval Workflow)</h2>
            {canRaiseRequisition && (
              <form onSubmit={handleCreateRequisition} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-2">
                  <label htmlFor="req-num" className="block text-xs font-semibold text-slate-700 mb-1">Req # *</label>
                  <input id="req-num" required value={reqForm.reqNumber} onChange={(e) => setReqForm({ ...reqForm, reqNumber: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
                <div className="md:col-span-4">
                  <SearchableSelect
                    id="req-mat"
                    label="Material *"
                    value={reqForm.materialId}
                    onChange={(val) => setReqForm({ ...reqForm, materialId: val })}
                    options={masterMaterials.map((m) => ({ value: m.id, code: m.code, label: m.name, subtitle: m.unit }))}
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="req-qty" className="block text-xs font-semibold text-slate-700 mb-1">Qty *</label>
                  <input id="req-qty" type="number" step="0.001" required value={reqForm.quantity} onChange={(e) => setReqForm({ ...reqForm, quantity: e.target.value })} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="req-notes" className="block text-xs font-semibold text-slate-700 mb-1">Needed By / Notes</label>
                  <input id="req-notes" value={reqForm.notes} onChange={(e) => setReqForm({ ...reqForm, notes: e.target.value })} placeholder="Urgent site need" className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <button type="submit" className="md:col-span-2 min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold">
                  Raise Requisition
                </button>
              </form>
            )}
            {requisitions.length === 0 ? (
              <p className="text-xs text-slate-500">No material requisitions raised yet for this project.</p>
            ) : (
              <div className="space-y-2">
                {requisitions.map((r) => (
                  <div key={r.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap justify-between items-center gap-2 text-xs">
                    <div>
                      <span className="font-mono font-bold mr-2">{r.reqNumber}</span>
                      <span>{r.items.map((it) => `${it.material.code}: ${it.quantity} ${it.material.unit}`).join(', ')}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge label={r.status} tone={r.status === 'ORDERED' ? 'emerald' : r.status === 'REJECTED' ? 'red' : r.status === 'APPROVED' ? 'blue' : 'amber'} />
                      {canApproveRequisition && r.status === 'PENDING' && (
                        <>
                          <button type="button" onClick={() => handleRequisitionStatus(r.id, 'APPROVED')} className="min-h-[36px] px-2.5 py-1 rounded bg-emerald-700 text-white font-bold">Approve</button>
                          <button type="button" onClick={() => handleRequisitionStatus(r.id, 'REJECTED')} className="min-h-[36px] px-2.5 py-1 rounded bg-red-100 text-red-900 font-bold">Reject</button>
                        </>
                      )}
                      {can('inventory:req_po') && r.status === 'APPROVED' && r.items.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPoForm((p) => ({
                              ...p,
                              requisitionId: r.id,
                              items: r.items.map((it, i) => ({
                                key: `po-req-${i}`,
                                materialId: it.materialId,
                                orderedQty: String(it.quantity),
                                unitRate: String(it.estimatedRate || 0),
                                gstRate: '18',
                              })),
                            }))
                          }
                          className="min-h-[36px] px-2.5 py-1 rounded bg-amber-600 text-white font-bold"
                        >
                          Use in PO
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {can('inventory:req_po') && (
            <form onSubmit={handleCreatePo} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">Issue Purchase Order (Multi-Line + GST)</h2>
                <button
                  type="button"
                  onClick={() =>
                    setPoForm((p) => ({
                      ...p,
                      items: [...p.items, { key: String(Date.now()), materialId: '', orderedQty: '', unitRate: '0', gstRate: '18' }],
                    }))
                  }
                  className="min-h-[44px] px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold"
                >
                  + Add PO Row
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <div>
                  <label htmlFor="po-num" className="block text-xs font-semibold text-slate-700 mb-1">PO Number *</label>
                  <input id="po-num" required value={poForm.poNumber} onChange={(e) => setPoForm({ ...poForm, poNumber: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm" />
                </div>
                <SearchableSelect
                  id="po-ven"
                  label="Supplier *"
                  placeholder="Search supplier..."
                  value={poForm.vendorId}
                  onChange={(val) => setPoForm({ ...poForm, vendorId: val })}
                  options={vendors.map((v) => ({
                    value: v.id,
                    code: v.vendorCode || undefined,
                    label: v.name,
                    subtitle: [v.supplierType?.replace(/_/g, ' '), v.gstNumber || ''].filter(Boolean).join(' · '),
                  }))}
                />
                <div>
                  <label htmlFor="po-wh" className="block text-xs font-semibold text-slate-700 mb-1">Destination Warehouse</label>
                  <select id="po-wh" value={poForm.warehouseId} onChange={(e) => setPoForm({ ...poForm, warehouseId: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs">
                    <option value="">Project Store</option>
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="po-exp" className="block text-xs font-semibold text-slate-700 mb-1">Expected Delivery</label>
                  <input id="po-exp" type="date" value={poForm.expectedDate} onChange={(e) => setPoForm({ ...poForm, expectedDate: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="po-terms" className="block text-xs font-semibold text-slate-700 mb-1">Payment Terms</label>
                  <input id="po-terms" value={poForm.paymentTerms} onChange={(e) => setPoForm({ ...poForm, paymentTerms: e.target.value })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="po-tmode" className="block text-xs font-semibold text-slate-700 mb-1">Tax Mode</label>
                  <select id="po-tmode" value={poForm.taxMode} onChange={(e) => setPoForm({ ...poForm, taxMode: e.target.value as 'INTRA_STATE' | 'INTER_STATE' })} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs">
                    <option value="INTRA_STATE">Intra-State (CGST + SGST)</option>
                    <option value="INTER_STATE">Inter-State (IGST)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                {poForm.items.map((item, idx) => (
                  <div key={item.key} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="sm:col-span-5">
                      <SearchableSelect
                        label={`Material #${idx + 1}`}
                        value={item.materialId}
                        onChange={(val) => {
                          const mat = masterMaterials.find((m) => m.id === val) || materials.find((m) => m.id === val);
                          const mappedRate = poForm.vendorId
                            ? mat?.mappedVendors?.find((vm) => vm.vendorId === poForm.vendorId)?.preferredRate
                            : undefined;
                          const bestRate = mappedRate !== null && mappedRate !== undefined ? mappedRate : (mat?.standardRate ?? 0);
                          setPoForm((p) => ({
                            ...p,
                            items: p.items.map((r, i) =>
                              i === idx
                                ? {
                                    ...r,
                                    materialId: val,
                                    unitRate: String(bestRate),
                                    gstRate: String(mat?.defaultGstRate ?? 18),
                                  }
                                : r
                            ),
                          }));
                        }}
                        options={masterMaterials.map((m) => {
                          const mapped = poForm.vendorId ? m.mappedVendors?.find((vm) => vm.vendorId === poForm.vendorId) : undefined;
                          return {
                            value: m.id,
                            code: m.code,
                            label: m.name,
                            subtitle: [m.unit, mapped?.preferredRate ? `Supplier Rate ₹${mapped.preferredRate}` : ''].filter(Boolean).join(' · '),
                          };
                        })}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor={`po-qty-${item.key}`} className="block text-xs font-semibold text-slate-700 mb-1">Qty *</label>
                      <input id={`po-qty-${item.key}`} type="number" step="0.001" required value={item.orderedQty} onChange={(e) => setPoForm((p) => ({ ...p, items: p.items.map((r, i) => (i === idx ? { ...r, orderedQty: e.target.value } : r)) }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white" />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor={`po-rt-${item.key}`} className="block text-xs font-semibold text-slate-700 mb-1">Rate ₹ *</label>
                      <input id={`po-rt-${item.key}`} type="number" step="0.01" required value={item.unitRate} onChange={(e) => setPoForm((p) => ({ ...p, items: p.items.map((r, i) => (i === idx ? { ...r, unitRate: e.target.value } : r)) }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white" />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor={`po-gst-${item.key}`} className="block text-xs font-semibold text-slate-700 mb-1">GST %</label>
                      <input id={`po-gst-${item.key}`} type="number" step="0.5" value={item.gstRate} onChange={(e) => setPoForm((p) => ({ ...p, items: p.items.map((r, i) => (i === idx ? { ...r, gstRate: e.target.value } : r)) }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white" />
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      {poForm.items.length > 1 && (
                        <button type="button" aria-label="Remove PO row" onClick={() => setPoForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))} className="min-h-[44px] min-w-[36px] inline-flex items-center justify-center rounded border border-red-200 bg-red-50 text-red-700">
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {!financialRedacted && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                  <div className="text-slate-600">
                    Taxable: <span className="font-semibold text-slate-900">₹{poTotals.taxable.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                    {' · '}
                    {poForm.taxMode === 'INTRA_STATE' ? (
                      <>
                        CGST + SGST: <span className="font-semibold text-slate-900">₹{(poTotals.gst / 2).toLocaleString('en-IN', { maximumFractionDigits: 2 })} + ₹{(poTotals.gst / 2).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                      </>
                    ) : (
                      <>
                        IGST: <span className="font-semibold text-slate-900">₹{poTotals.gst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                      </>
                    )}
                  </div>
                  <div className="text-sm font-bold text-slate-900">
                    PO Total: ₹{poTotals.total.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                  </div>
                </div>
              )}

              <button type="submit" className="min-h-[44px] px-5 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold">
                Issue PO
              </button>
            </form>
          )}

          {can('inventory:grn_issue') && (
            <MaterialsInPanel fixedProjectId={projectId} pos={pos as any} onPosted={loadAll} />
          )}

          {(can('inventory:grn_issue') || can('inventory:manage')) && (
            <form onSubmit={handlePurchaseReturn} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Undo2 className="w-4 h-4 text-red-600" aria-hidden="true" />
                <span>Purchase Return to Supplier</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
                <SearchableSelect
                  id="pret-ven"
                  label="Supplier *"
                  value={purRetForm.vendorId}
                  onChange={(val) => setPurRetForm((f) => ({ ...f, vendorId: val }))}
                  options={vendors.map((v) => ({ value: v.id, code: v.vendorCode || undefined, label: v.name }))}
                />
                <SearchableSelect
                  id="pret-mat"
                  label="Material *"
                  value={purRetForm.materialId}
                  onChange={(val) => setPurRetForm((f) => ({ ...f, materialId: val }))}
                  options={materials.map((m) => ({ value: m.id, code: m.code, label: m.name, subtitle: `Avail: ${m.remainingQty ?? m.currentStock} ${m.unit}` }))}
                />
                <div>
                  <label htmlFor="pret-qty" className="block text-xs font-semibold text-slate-700 mb-1">Return Qty *</label>
                  <input id="pret-qty" type="number" step="0.001" required value={purRetForm.quantity} onChange={(e) => setPurRetForm((f) => ({ ...f, quantity: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                </div>
                <div>
                  <label htmlFor="pret-rsn" className="block text-xs font-semibold text-slate-700 mb-1">Reason Code</label>
                  <select id="pret-rsn" value={purRetForm.reasonCode} onChange={(e) => setPurRetForm((f) => ({ ...f, reasonCode: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                    <option value="DAMAGED_ON_RECEIPT">Damaged on Receipt</option>
                    <option value="QUALITY_REJECTED">Quality Rejected</option>
                    <option value="EXCESS_DELIVERY">Excess Delivery</option>
                    <option value="OTHER">Other Return</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pret-vch" className="block text-xs font-semibold text-slate-700 mb-1">Debit / Return Slip #</label>
                  <input id="pret-vch" value={purRetForm.voucherNumber} onChange={(e) => setPurRetForm((f) => ({ ...f, voucherNumber: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono" />
                </div>
                <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg bg-red-700 text-white text-xs font-bold">
                  Post Purchase Return
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <h3 className="font-bold text-slate-900 mb-3">Purchase Orders</h3>
              {pos.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No Purchase Orders issued yet.</p>
              ) : (
                <div className="space-y-2">
                  {pos.map((p) => (
                    <div key={p.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex justify-between items-center text-sm gap-2">
                      <div>
                        <div className="font-mono font-bold">{p.poNumber}</div>
                        <div className="text-xs text-slate-600">
                          {p.vendor.name} ·{' '}
                          {financialRedacted || p.totalAmount === null
                            ? 'Amount REDACTED'
                            : `₹${Number(p.totalAmount).toLocaleString('en-IN')}`}
                          {p.paymentTerms ? ` · ${p.paymentTerms}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge label={p.status} />
                        {canApproveRequisition && p.status === 'ISSUED' && (
                          <button type="button" onClick={() => handleCancelPo(p.id)} className="px-2 py-1 rounded border border-red-200 bg-red-50 text-red-800 text-xs font-semibold">
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <h3 className="font-bold text-slate-900 mb-3">Recent GRNs</h3>
              {grns.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No GRNs recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {grns.map((g) => (
                    <div key={g.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-sm">
                      <div className="flex justify-between">
                        <span className="font-mono font-bold">{g.grnNumber}</span>
                        <span className="text-xs text-slate-500">{String(g.receivedDate).slice(0, 10)}</span>
                      </div>
                      <div className="text-xs text-slate-600">
                        {g.vendor.name} {g.po ? `· PO ${g.po.poNumber}` : ''}
                        {!financialRedacted && g.totalAmount !== null && g.totalAmount !== undefined
                          ? ` · ₹${Number(g.totalAmount).toLocaleString('en-IN')}`
                          : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5. STOCK MOVEMENT & LEDGER */}
      {tab === 'movement' && (
        <div className="space-y-6">
          {can('inventory:grn_issue') && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Package className="w-4 h-4 text-amber-600" aria-hidden="true" />
                    <span>{t('inventory.recordMovement')}</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setBulkMode((v) => !v)}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800"
                  >
                    {bulkMode ? 'Single Entry' : 'Bulk Consumption / Issues'}
                  </button>
                </div>

                {!bulkMode ? (
                  <form onSubmit={handleMovementSubmit} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <SearchableSelect
                        id="inv-move-mat"
                        label="Material"
                        placeholder="Search material code/name..."
                        value={moveForm.materialId}
                        onChange={(val) => setMoveForm({ ...moveForm, materialId: val })}
                        options={materials.map((m) => ({
                          value: m.id,
                          code: m.code,
                          label: m.name,
                          subtitle: `Avail: ${m.remainingQty ?? m.currentStock} ${m.unit}`,
                        }))}
                      />
                      <div>
                        <label htmlFor="inv-move-type" className="block text-xs font-semibold text-slate-700 mb-1">Movement Type</label>
                        <select
                          id="inv-move-type"
                          value={moveForm.movementType}
                          onChange={(e) => setMoveForm({ ...moveForm, movementType: e.target.value })}
                          className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        >
                          <option value="SITE_RECEIPT">Site Receipt (+ Pool)</option>
                          <option value="SITE_ISSUE">Site Issue (-)</option>
                          <option value="CONSUMPTION">Site Consumption (-)</option>
                          <option value="RETURN">Return Material</option>
                          <option value="WASTE">Wastage / Scrap (-)</option>
                          <option value="RECONCILIATION_ADJ">Stock Adjustment</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <div>
                        <label htmlFor="inv-move-qty" className="block text-xs font-semibold text-slate-700 mb-1">Quantity *</label>
                        <input
                          id="inv-move-qty"
                          type="number"
                          step="0.001"
                          required
                          value={moveForm.quantity}
                          onChange={(e) => setMoveForm({ ...moveForm, quantity: e.target.value })}
                          className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="inv-move-boq" className="block text-xs font-semibold text-slate-700 mb-1">BOQ Item</label>
                        <select
                          id="inv-move-boq"
                          value={moveForm.boqItemId}
                          onChange={(e) => setMoveForm({ ...moveForm, boqItemId: e.target.value })}
                          className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        >
                          <option value="">General Store</option>
                          {boqItems.map((b) => (
                            <option key={b.id} value={b.id}>{b.itemCode}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="inv-move-dsr" className="block text-xs font-semibold text-slate-700 mb-1">Daily Site Report</label>
                        <select
                          id="inv-move-dsr"
                          value={moveForm.reportId}
                          onChange={(e) => setMoveForm({ ...moveForm, reportId: e.target.value })}
                          className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        >
                          <option value="">Optional DSR link</option>
                          {dsrs.map((d) => {
                            const notes = d.summaryEn?.trim();
                            const suffix = notes
                              ? ` — ${notes.slice(0, 32)}${notes.length > 32 ? '…' : ''}`
                              : ` · #${d.id.slice(0, 6)}`;
                            return (
                              <option key={d.id} value={d.id}>
                                {String(d.reportDate).slice(0, 10)} ({d.weather || 'N/A'}{d.status ? ` · ${d.status}` : ''}){suffix}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <div>
                        <label htmlFor="inv-move-vch" className="block text-xs font-semibold text-slate-700 mb-1">Voucher / Slip #</label>
                        <input
                          id="inv-move-vch"
                          value={moveForm.voucherNumber}
                          onChange={(e) => setMoveForm({ ...moveForm, voucherNumber: e.target.value })}
                          placeholder="SLIP-01"
                          className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
                        />
                      </div>
                      {moveForm.movementType === 'RETURN' && (
                        <div>
                          <label htmlFor="inv-move-cond" className="block text-xs font-semibold text-slate-700 mb-1">Return Condition</label>
                          <select
                            id="inv-move-cond"
                            value={moveForm.condition}
                            onChange={(e) => setMoveForm({ ...moveForm, condition: e.target.value })}
                            className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                          >
                            <option value="GOOD">Usable (Restock)</option>
                            <option value="DAMAGED">Damaged (Scrap)</option>
                          </select>
                        </div>
                      )}
                      <div>
                        <label htmlFor="inv-move-rem" className="block text-xs font-semibold text-slate-700 mb-1">Remarks</label>
                        <input
                          id="inv-move-rem"
                          value={moveForm.remarks}
                          onChange={(e) => setMoveForm({ ...moveForm, remarks: e.target.value })}
                          className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" className="min-h-[44px] px-4 py-2.5 rounded-lg bg-amber-600 text-white text-sm font-bold">
                        Record Movement
                      </button>
                      <button
                        type="button"
                        onClick={handleQueueOfflineMovement}
                        className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
                      >
                        Queue Offline
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleBulkMovements} className="space-y-2.5">
                    {bulkRows.map((row, idx) => (
                      <div key={row.key} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="sm:col-span-5">
                          <SearchableSelect
                            label={`Mat #${idx + 1}`}
                            value={row.materialId}
                            onChange={(val) => setBulkRows((p) => p.map((r, i) => (i === idx ? { ...r, materialId: val } : r)))}
                            options={materials.map((m) => ({ value: m.id, code: m.code, label: m.name, subtitle: `${m.remainingQty ?? m.currentStock} ${m.unit}` }))}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label htmlFor={`bm-t-${row.key}`} className="block text-[11px] font-semibold text-slate-700 mb-1">Type</label>
                          <select id={`bm-t-${row.key}`} value={row.movementType} onChange={(e) => setBulkRows((p) => p.map((r, i) => (i === idx ? { ...r, movementType: e.target.value } : r)))} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                            <option value="SITE_ISSUE">Issue</option>
                            <option value="CONSUMPTION">Consume</option>
                            <option value="SITE_RECEIPT">Receipt</option>
                            <option value="RETURN">Return</option>
                            <option value="WASTE">Waste</option>
                          </select>
                        </div>
                        <div className="sm:col-span-3">
                          <label htmlFor={`bm-q-${row.key}`} className="block text-[11px] font-semibold text-slate-700 mb-1">Qty *</label>
                          <input id={`bm-q-${row.key}`} type="number" step="0.001" required value={row.quantity} onChange={(e) => setBulkRows((p) => p.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)))} className="w-full min-h-[44px] px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white" />
                        </div>
                        <div className="sm:col-span-1 flex justify-end">
                          {bulkRows.length > 1 && (
                            <button type="button" onClick={() => setBulkRows((p) => p.filter((_, i) => i !== idx))} aria-label="Remove row" className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded border border-red-200 bg-red-50 text-red-700">
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setBulkRows((p) => [...p, { key: String(Date.now()), materialId: '', movementType: 'SITE_ISSUE', quantity: '', boqItemId: '', remarks: '' }])} className="min-h-[44px] px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold">
                        + Row
                      </button>
                      <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold">
                        Post Bulk Movements
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div className="space-y-6">
                <form onSubmit={handleReconcile} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                    <span>{t('inventory.reconcile')}</span>
                  </h2>
                  <SearchableSelect
                    id="inv-rec-mat"
                    label="Material"
                    value={reconcileForm.materialId}
                    onChange={(val) => setReconcileForm({ ...reconcileForm, materialId: val })}
                    options={materials.map((m) => ({
                      value: m.id,
                      code: m.code,
                      label: m.name,
                      subtitle: `Book: ${m.remainingQty ?? m.currentStock} ${m.unit}`,
                    }))}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="inv-rec-phy" className="block text-xs font-semibold text-slate-700 mb-1">Physical Verified Count *</label>
                      <input
                        id="inv-rec-phy"
                        type="number"
                        step="0.001"
                        required
                        value={reconcileForm.physicalCount}
                        onChange={(e) => setReconcileForm({ ...reconcileForm, physicalCount: e.target.value })}
                        className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="inv-rec-rem" className="block text-xs font-semibold text-slate-700 mb-1">Audit Note</label>
                      <input
                        id="inv-rec-rem"
                        value={reconcileForm.remarks}
                        onChange={(e) => setReconcileForm({ ...reconcileForm, remarks: e.target.value })}
                        className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                  </div>
                  <button type="submit" className="min-h-[44px] px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-bold">
                    Post Reconciliation Adjustment
                  </button>
                </form>

                <form onSubmit={handleProjectTransfer} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <ArrowRightLeft className="w-4 h-4 text-amber-600" aria-hidden="true" />
                    <span>Project Material Transfer / Return to Warehouse</span>
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="ptx-type" className="block text-xs font-semibold text-slate-700 mb-1">Transfer Direction</label>
                      <select
                        id="ptx-type"
                        value={transferForm.transferType}
                        onChange={(e) => setTransferForm((f) => ({ ...f, transferType: e.target.value as 'PROJECT_TO_WAREHOUSE' | 'PROJECT_TO_PROJECT' }))}
                        className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
                      >
                        <option value="PROJECT_TO_WAREHOUSE">Project → Central Warehouse (Return)</option>
                        <option value="PROJECT_TO_PROJECT">Project → Another Project</option>
                      </select>
                    </div>
                    <SearchableSelect
                      id="ptx-mat"
                      label="Material *"
                      value={transferForm.materialId}
                      onChange={(val) => setTransferForm((f) => ({ ...f, materialId: val }))}
                      options={materials.map((m) => ({ value: m.id, code: m.code, label: m.name, subtitle: `${m.remainingQty ?? m.currentStock} ${m.unit}` }))}
                    />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {transferForm.transferType === 'PROJECT_TO_WAREHOUSE' ? (
                      <div>
                        <label htmlFor="ptx-dwh" className="block text-xs font-semibold text-slate-700 mb-1">Destination Warehouse</label>
                        <select id="ptx-dwh" value={transferForm.destinationWarehouseId} onChange={(e) => setTransferForm((f) => ({ ...f, destinationWarehouseId: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                          <option value="">Main Central Pool</option>
                          {warehouses.filter((w) => w.locationType === 'CENTRAL').map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                        </select>
                      </div>
                    ) : (
                      <div>
                        <label htmlFor="ptx-toproj" className="block text-xs font-semibold text-slate-700 mb-1">Target Project *</label>
                        <select id="ptx-toproj" required value={transferForm.toProjectId} onChange={(e) => setTransferForm((f) => ({ ...f, toProjectId: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                          <option value="">Select project...</option>
                          {projects.filter((p) => p.id !== projectId).map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                        </select>
                      </div>
                    )}
                    <div>
                      <label htmlFor="ptx-qty" className="block text-xs font-semibold text-slate-700 mb-1">Quantity *</label>
                      <input id="ptx-qty" type="number" step="0.001" required value={transferForm.quantity} onChange={(e) => setTransferForm((f) => ({ ...f, quantity: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                    </div>
                    <div>
                      <label htmlFor="ptx-cond" className="block text-xs font-semibold text-slate-700 mb-1">Condition</label>
                      <select id="ptx-cond" value={transferForm.condition} onChange={(e) => setTransferForm((f) => ({ ...f, condition: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs">
                        <option value="GOOD">Good (Reusable Stock)</option>
                        <option value="DAMAGED">Damaged</option>
                      </select>
                    </div>
                  </div>
                  <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold">
                    Execute Transfer
                  </button>
                </form>
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-900 flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-slate-700" aria-hidden="true" />
                <span>Immutable Stock Ledger (This Project)</span>
              </div>
              {ledgerMatFilter && (
                <button type="button" onClick={() => setLedgerMatFilter('')} className="text-xs font-semibold text-amber-700 underline">
                  Clear material filter ({filteredLedger.length} shown)
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                    <th className="p-3">Time</th>
                    <th className="p-3">Material</th>
                    <th className="p-3">Movement</th>
                    <th className="p-3 text-right">Qty Delta</th>
                    <th className="p-3 text-right">Total Cost</th>
                    <th className="p-3">Remarks</th>
                    <th className="p-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLedger.map((l) => (
                    <tr key={l.id} className="border-b border-slate-100">
                      <td className="p-3 text-xs">{String(l.occurredAt).slice(0, 10)}</td>
                      <td className="p-3 font-medium">{l.material.code} — {l.material.name}</td>
                      <td className="p-3"><StatusBadge label={l.movementType} /></td>
                      <td className={`p-3 text-right font-mono font-bold ${Number(l.quantityDelta) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                        {Number(l.quantityDelta) > 0 ? `+${l.quantityDelta}` : l.quantityDelta}
                      </td>
                      <td className="p-3 text-right">
                        {financialRedacted || l.totalCost === null
                          ? 'REDACTED'
                          : `₹${Number(l.totalCost).toLocaleString('en-IN')}`}
                      </td>
                      <td className="p-3 text-xs text-slate-600">
                        {l.voucherNumber ? `[${l.voucherNumber}] ` : ''}
                        {l.remarks || '—'}
                      </td>
                      <td className="p-3">
                        {l.isReversed ? (
                          <StatusBadge label={t('inventory.reversed')} tone="slate" />
                        ) : l.movementType === 'REVERSAL' ? (
                          <StatusBadge label="REVERSAL" tone="blue" />
                        ) : can('inventory:reverse') ? (
                          <button
                            type="button"
                            onClick={() => requestReverseLedger(l.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-300 bg-red-50 hover:bg-red-100 text-red-900 text-xs font-semibold"
                          >
                            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('inventory.undo')}</span>
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                  {filteredLedger.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-slate-500">
                        No ledger movements match the active filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 6. PROJECT ALLOCATION */}
      {tab === 'allocation' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 font-bold text-slate-900">
              Project Material Allocations vs Receipts & Site Consumption
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-700">
                    <th className="p-3">Code</th>
                    <th className="p-3">Material</th>
                    <th className="p-3 text-right">Allocated</th>
                    <th className="p-3 text-right">Received</th>
                    <th className="p-3 text-right">Issued</th>
                    <th className="p-3 text-right">Consumed</th>
                    <th className="p-3 text-right">Returned</th>
                    <th className="p-3 text-right">Balance</th>
                    <th className="p-3">Discrepancy / Action</th>
                  </tr>
                </thead>
                <tbody>
                  {materials.map((m) => (
                    <tr key={m.id} className="border-b border-slate-100">
                      <td className="p-3 font-mono text-xs font-bold">{m.code}</td>
                      <td className="p-3 font-semibold">{m.name}</td>
                      <td className="p-3 text-right font-mono">{m.allocatedQty ?? 0}</td>
                      <td className="p-3 text-right font-mono">{m.receivedQty ?? 0}</td>
                      <td className="p-3 text-right font-mono">{m.issuedQty ?? 0}</td>
                      <td className="p-3 text-right font-mono">{m.actualConsumedQty ?? m.consumedQty ?? 0}</td>
                      <td className="p-3 text-right font-mono">{m.returnedQty ?? 0}</td>
                      <td className="p-3 text-right font-bold">{m.remainingQty ?? m.currentStock} {m.unit}</td>
                      <td className="p-3">
                        {m.hasDiscrepancyAlert && can('inventory:grn_issue') ? (
                          <button
                            type="button"
                            onClick={() => handleQuickSiteReceipt(m)}
                            className="min-h-[36px] px-2.5 py-1 rounded bg-amber-600 text-white text-xs font-bold"
                          >
                            Confirm Receipt (+{m.deliveryDiscrepancyQty})
                          </button>
                        ) : (
                          <StatusBadge label="Balanced" tone="emerald" />
                        )}
                      </td>
                    </tr>
                  ))}
                  {materials.length === 0 && (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-slate-500">
                        No project material allocations recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {can('inventory:req_po') && (
              <form onSubmit={handleAllocateFromPool} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Allocate Materials from Central Warehouse</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <SearchableSelect
                    id="alloc-pool-mat"
                    label="Central Pool Material *"
                    value={allocForm.materialId}
                    onChange={(val) => setAllocForm((f) => ({ ...f, materialId: val }))}
                    options={poolMaterials.map((m) => ({
                      value: m.id,
                      code: m.code,
                      label: m.name,
                      subtitle: `Unallocated Avail: ${m.companyRemainingQty} ${m.unit}`,
                    }))}
                  />
                  <div>
                    <label htmlFor="alloc-wh" className="block text-xs font-semibold text-slate-700 mb-1">Source Warehouse</label>
                    <select id="alloc-wh" value={allocForm.sourceWarehouseId} onChange={(e) => setAllocForm((f) => ({ ...f, sourceWarehouseId: e.target.value }))} className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs">
                      <option value="">Main Central Pool</option>
                      {warehouses.filter((w) => w.locationType === 'CENTRAL').map((w) => (
                        <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="alloc-qty" className="block text-xs font-semibold text-slate-700 mb-1">Quantity *</label>
                    <input id="alloc-qty" type="number" step="0.001" required value={allocForm.quantity} onChange={(e) => setAllocForm((f) => ({ ...f, quantity: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                  <div>
                    <label htmlFor="alloc-vch" className="block text-xs font-semibold text-slate-700 mb-1">Voucher #</label>
                    <input id="alloc-vch" value={allocForm.voucherNumber} onChange={(e) => setAllocForm((f) => ({ ...f, voucherNumber: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                  <div>
                    <label htmlFor="alloc-rem" className="block text-xs font-semibold text-slate-700 mb-1">Remarks</label>
                    <input id="alloc-rem" value={allocForm.remarks} onChange={(e) => setAllocForm((f) => ({ ...f, remarks: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                </div>
                <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold">
                  Allocate to Project
                </button>
              </form>
            )}

            {can('fleet:manage') && (
              <form onSubmit={handleAssignMachineryToProject} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Assign Central Machinery Asset to Project</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <SearchableSelect
                    id="mach-assign-id"
                    label="Available Machinery Asset *"
                    value={machAllocForm.equipmentId}
                    onChange={(val) => setMachAllocForm((f) => ({ ...f, equipmentId: val }))}
                    options={equipment
                      .filter((eq) => eq.status === 'ACTIVE' && !eq.activeAllocation)
                      .map((eq) => ({
                        value: eq.id,
                        code: eq.assetCode,
                        label: eq.name,
                        subtitle: `${eq.ownership} · Meter ${eq.currentMeterHours}`,
                      }))}
                  />
                  <div>
                    <label htmlFor="mach-op" className="block text-xs font-semibold text-slate-700 mb-1">Operator</label>
                    <input id="mach-op" value={machAllocForm.operatorName} onChange={(e) => setMachAllocForm((f) => ({ ...f, operatorName: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="mach-from" className="block text-xs font-semibold text-slate-700 mb-1">Assigned From *</label>
                    <input id="mach-from" type="date" required value={machAllocForm.assignedFrom} onChange={(e) => setMachAllocForm((f) => ({ ...f, assignedFrom: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                  <div>
                    <label htmlFor="mach-to" className="block text-xs font-semibold text-slate-700 mb-1">Expected Return</label>
                    <input id="mach-to" type="date" value={machAllocForm.assignedTo} onChange={(e) => setMachAllocForm((f) => ({ ...f, assignedTo: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                  <div>
                    <label htmlFor="mach-meter" className="block text-xs font-semibold text-slate-700 mb-1">Start Meter</label>
                    <input id="mach-meter" type="number" step="0.1" value={machAllocForm.startMeterReading} onChange={(e) => setMachAllocForm((f) => ({ ...f, startMeterReading: e.target.value }))} className="w-full min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 text-xs" />
                  </div>
                </div>
                <button type="submit" className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold">
                  Assign Machinery to Project
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* 7. INVENTORY REPORTS */}
      {tab === 'reports' && <InventoryReportsPanel fixedProjectId={projectId} />}

      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        tone={confirmState.tone}
        onConfirm={() => confirmState.onConfirm(confirmState.withReason ? undoReason : undefined)}
        onCancel={() => setConfirmState((s) => ({ ...s, open: false }))}
      >
        {confirmState.withReason && (
          <div>
            <label htmlFor="undo-reason" className="block text-xs font-semibold text-slate-700 mb-1">
              Reversal Reason (optional)
            </label>
            <input
              id="undo-reason"
              value={undoReason}
              onChange={(e) => setUndoReason(e.target.value)}
              placeholder="e.g. Incorrect quantity entered"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
        )}
      </ConfirmDialog>

      <HistoryModal
        open={historyOpen}
        title={historyData ? `${historyData.material.code} — ${historyData.material.name}` : 'Material History'}
        subtitle="Project ledger movements"
        onClose={() => setHistoryOpen(false)}
      >
        {historyData && (() => {
          const histRedacted = Boolean(historyData.financialRedacted);
          const formatCurrency = (val: string | number | null | undefined) => {
            if (histRedacted) return 'REDACTED';
            if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
              return '—';
            }
            return `₹${Number(val).toLocaleString('en-IN')}`;
          };
          return (
            <div className="space-y-2 text-xs">
              {(histRedacted ||
                (historyData.summary &&
                  (historyData.summary.avgUnitRate !== undefined ||
                    historyData.summary.totalIssuedCost !== undefined))) && (
                <div className="p-2.5 rounded-lg bg-slate-100 border border-slate-200 flex flex-wrap gap-3 text-slate-700 font-medium">
                  <span>Avg Rate: {formatCurrency(historyData.summary?.avgUnitRate)}</span>
                  <span>Issued Cost: {formatCurrency(historyData.summary?.totalIssuedCost)}</span>
                  <span>Wasted Cost: {formatCurrency(historyData.summary?.totalWastedCost)}</span>
                </div>
              )}
              {historyData.ledger.map((row) => (
                <div key={row.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2">
                  <div>
                    <span className="font-bold">{row.movementType}</span>
                    {row.batchNo && <span className="ml-2 font-mono text-slate-500">Batch: {row.batchNo}</span>}
                    <div className="text-slate-600">{row.remarks || '—'}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-bold">
                      {Number(row.quantityDelta) > 0 ? `+${row.quantityDelta}` : row.quantityDelta} {historyData.material.unit}
                    </div>
                    <div className="font-mono text-slate-700">
                      Rate: {formatCurrency(row.unitRate)} · Cost: {formatCurrency(row.totalCost)}
                    </div>
                    <div className="text-slate-500">{String(row.occurredAt).slice(0, 10)}</div>
                  </div>
                </div>
              ))}
            </div>
          );
        })()}
      </HistoryModal>
    </div>
  );
}
