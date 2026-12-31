import { Prisma } from '@prisma/client';
import { prisma } from './prisma';

export type LockableTable = 'Material' | 'Equipment' | 'Worker' | 'SparePart' | 'Project' | 'RaBill';

export class HttpError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'HttpError';
  }
}

/**
 * Acquires a PostgreSQL row-level exclusive lock (FOR UPDATE) inside an active transaction
 * so concurrent allocations/issues serialize on the target aggregate row.
 */
export async function lockRowForUpdate(
  tx: Prisma.TransactionClient,
  table: LockableTable,
  id: string
): Promise<void> {
  const client = tx as unknown as {
    $queryRawUnsafe?: (query: string, ...values: unknown[]) => Promise<unknown>;
  };
  if (typeof client.$queryRawUnsafe === 'function') {
    await client.$queryRawUnsafe(`SELECT id FROM "${table}" WHERE id = $1 FOR UPDATE`, id);
  }
}

export function isConcurrencyConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  return code === 'P2034' || code === '40001' || code === '40P01';
}

export async function runLockedTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(fn, {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    maxWait: 5000,
    timeout: 10000,
  });
}
