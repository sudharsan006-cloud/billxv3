import { api } from '../api/client';
import { offlineDb, OfflineEntityType, OfflineMutationRecord } from './db';

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sync-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function queueOfflineMutation(
  projectId: string,
  entityType: OfflineEntityType,
  payload: Record<string, unknown>
): Promise<OfflineMutationRecord> {
  const record: OfflineMutationRecord = {
    clientSyncId: String(payload.clientSyncId || makeUuid()),
    projectId,
    entityType,
    clientUpdatedAt: new Date().toISOString(),
    payload,
    status: 'PENDING',
  };
  await offlineDb.mutations.put(record);
  return record;
}

export async function listQueuedMutations(projectId?: string): Promise<OfflineMutationRecord[]> {
  if (projectId) {
    return offlineDb.mutations.where('projectId').equals(projectId).toArray();
  }
  return offlineDb.mutations.toArray();
}

export async function refreshOfflineBootstrap(projectId: string): Promise<unknown> {
  const res = await api.get(`/sync/projects/${projectId}/bootstrap`);
  const data = res.data?.data ?? null;
  await offlineDb.bootstrap.put({
    projectId,
    syncedAt: res.data?.syncedAt || new Date().toISOString(),
    data,
  });
  return data;
}

export async function getOfflineBootstrap(projectId: string): Promise<unknown> {
  const cached = await offlineDb.bootstrap.get(projectId);
  return cached?.data ?? null;
}

export async function flushOfflineQueue(projectId: string): Promise<{
  appliedCount: number;
  deduplicatedCount: number;
  conflictCount: number;
}> {
  const pending = await offlineDb.mutations
    .where({ projectId, status: 'PENDING' })
    .toArray();

  if (pending.length === 0) {
    return { appliedCount: 0, deduplicatedCount: 0, conflictCount: 0 };
  }

  const res = await api.post(`/sync/projects/${projectId}/batch`, {
    mutations: pending.map((m) => ({
      clientSyncId: m.clientSyncId,
      entityType: m.entityType,
      clientUpdatedAt: m.clientUpdatedAt,
      payload: m.payload,
    })),
  });

  const { applied = [], deduplicated = [], conflicts = [], errors = [] } = res.data || {};
  for (const a of applied as Array<{ clientSyncId: string }>) {
    await offlineDb.mutations.delete(a.clientSyncId);
  }
  for (const d of deduplicated as Array<{ clientSyncId: string }>) {
    await offlineDb.mutations.delete(d.clientSyncId);
  }
  for (const c of conflicts as Array<{
    clientSyncId: string;
    reason: string;
    serverRecord: unknown;
  }>) {
    await offlineDb.mutations.update(c.clientSyncId, {
      status: 'CONFLICT',
      conflictReason: c.reason,
      serverRecord: c.serverRecord,
    });
  }
  for (const errItem of errors as Array<{ clientSyncId: string; error: string }>) {
    await offlineDb.mutations.update(errItem.clientSyncId, {
      status: 'CONFLICT',
      conflictReason: errItem.error,
    });
  }

  return {
    appliedCount: applied.length,
    deduplicatedCount: deduplicated.length,
    conflictCount: conflicts.length + errors.length,
  };
}

export async function resolveConflictMutation(
  clientSyncId: string,
  resolution: 'CLIENT_WINS' | 'SERVER_WINS'
): Promise<{ resolved: boolean; reason?: string }> {
  const rec = await offlineDb.mutations.get(clientSyncId);
  if (!rec) return { resolved: false, reason: 'Offline mutation not found.' };

  if (resolution === 'SERVER_WINS') {
    await offlineDb.mutations.delete(clientSyncId);
    return { resolved: true };
  }

  try {
    const res = await api.post(`/sync/projects/${rec.projectId}/batch`, {
      mutations: [
        {
          clientSyncId: rec.clientSyncId,
          entityType: rec.entityType,
          clientUpdatedAt: new Date().toISOString(),
          conflictResolution: 'CLIENT_WINS',
          payload: rec.payload,
        },
      ],
    });

    const { applied = [], deduplicated = [], conflicts = [], errors = [] } = res.data || {};
    const wasApplied = (applied as Array<{ clientSyncId: string }>).some(
      (a) => a.clientSyncId === rec.clientSyncId
    );
    const wasDeduplicated = (deduplicated as Array<{ clientSyncId: string }>).some(
      (d) => d.clientSyncId === rec.clientSyncId
    );

    if (wasApplied || wasDeduplicated) {
      await offlineDb.mutations.delete(clientSyncId);
      return { resolved: true };
    }

    const conflictItem = (
      conflicts as Array<{ clientSyncId: string; reason?: string; serverRecord?: unknown }>
    ).find((c) => c.clientSyncId === rec.clientSyncId);
    const errorItem = (errors as Array<{ clientSyncId: string; error?: string }>).find(
      (e) => e.clientSyncId === rec.clientSyncId
    );
    const reason =
      errorItem?.error || conflictItem?.reason || 'Server rejected conflict resolution.';

    await offlineDb.mutations.update(clientSyncId, {
      status: 'CONFLICT',
      conflictReason: reason,
      ...(conflictItem?.serverRecord !== undefined
        ? { serverRecord: conflictItem.serverRecord }
        : {}),
    });
    return { resolved: false, reason };
  } catch (err: unknown) {
    const respErr = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
    const reason =
      typeof respErr === 'string' && respErr.trim().length > 0
        ? respErr
        : err instanceof Error && err.message
          ? err.message
          : 'Failed to sync conflict resolution.';
    await offlineDb.mutations.update(clientSyncId, {
      status: 'CONFLICT',
      conflictReason: reason,
    });
    return { resolved: false, reason };
  }
}
