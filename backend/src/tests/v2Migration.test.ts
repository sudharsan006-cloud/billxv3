import fs from 'fs';
import path from 'path';
import { describe, it, expect, vi } from 'vitest';
import { ProjectType } from '@prisma/client';
import {
  extractV2DumpTables,
  transformV2Dump,
  runV2ToV3Migration,
  rollbackMigrationBatch,
} from '../modules/migration/v2MigrationEngine';
import { parseBoqWorkbook } from '../modules/boq/boqParser';

const v2LegacyRoot = path.resolve(__dirname, '../../../migration/v2_legacy');
const sqlDumpPath = path.join(v2LegacyRoot, 'database_backup_utf8.sql');

describe('Phase 3 V2 -> V3 Non-Destructive Migration & Legacy Excel Regression', () => {
  it('parses real V2 MariaDB SQL dump cleanly and preserves project/BOQ/RA Bill totals', () => {
    const sqlContent = fs.readFileSync(sqlDumpPath, 'utf-8');
    const tables = extractV2DumpTables(sqlContent);

    expect(tables.organizations.length).toBeGreaterThanOrEqual(6);
    expect(tables.users.length).toBeGreaterThanOrEqual(5);
    expect(tables.projects.length).toBeGreaterThanOrEqual(8);
    expect(tables.boq_items.length).toBeGreaterThan(20);
    expect(tables.ra_bills.length).toBeGreaterThanOrEqual(8);
    expect(tables.measurements.length).toBeGreaterThan(50);

    const transformed = transformV2Dump(sqlContent);

    const tktr = transformed.projects.find((p) => p.code === 'TKTR-NIP-001');
    expect(tktr).toBeDefined();
    expect(tktr!.contractValue).toBeCloseTo(46329919.93, 2);
    expect(tktr!.projectType).toBe('ROADS');

    const tktrRa1 = transformed.raBills.find((b) => b.legacyId === 'RA-001-TKTR0001');
    expect(tktrRa1).toBeDefined();
    expect(tktrRa1!.stage).toBe('PAID');
    expect(tktrRa1!.paidAmount).toBe(8456000);

    const tktrRa3 = transformed.raBills.find((b) => b.legacyId === 'RA-003-TKTR0001');
    expect(tktrRa3).toBeDefined();
    expect(tktrRa3!.stage).toBe('APPROVED');

    // Acceptance Test 8: Sum of legacy V2 material expenses equals derived V3 ledger issue totals
    const legacyMaterialSum = transformed.expenses
      .filter((e) => e.expenseType === 'MATERIAL')
      .reduce((s, e) => s + e.amount, 0);
    const derivedLedgerIssueSum = transformed.stockLedgerEntries
      .filter((e) => e.movementType === 'SITE_ISSUE')
      .reduce((s, e) => s + e.totalCost, 0);
    expect(legacyMaterialSum).toBeGreaterThan(0);
    expect(derivedLedgerIssueSum).toBeCloseTo(legacyMaterialSum, 2);
    expect(transformed.poolMaterials.length).toBeGreaterThanOrEqual(3);
    expect(transformed.poolEquipment.length).toBeGreaterThanOrEqual(1);
  });

  it('supports dry-run mode without touching database and clean batch rollback', async () => {
    const mockPrisma = {
      migrationBatch: {
        create: vi.fn(),
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-1',
          status: 'COMPLETED',
          summary: { projectIds: ['p1', 'p2'] },
        }),
        update: vi.fn(),
      },
      project: { deleteMany: vi.fn() },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<void>) =>
        fn({
          project: { deleteMany: vi.fn() },
          migrationBatch: { update: vi.fn() },
        })
      ),
    };

    const dryRes = await runV2ToV3Migration({
      prisma: mockPrisma as never,
      sqlFilePath: sqlDumpPath,
      dryRun: true,
    });

    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.counts.projects).toBeGreaterThanOrEqual(8);
    expect(mockPrisma.migrationBatch.create).not.toHaveBeenCalled();

    const rb = await rollbackMigrationBatch(mockPrisma as never, 'batch-1');
    expect(rb.rolledBackProjects).toBe(2);
  });

  it('regression: V3 BOQ parser ingests V2 legacy Standard_RA_Bill_Template.xlsx & Test V2 RA files', () => {
    const legacyFiles = [
      path.join(v2LegacyRoot, 'Standard_RA_Bill_Template.xlsx'),
      path.join(v2LegacyRoot, 'backend_test_data', 'RA_Bill_01_Test_V2.xlsx'),
      path.join(v2LegacyRoot, 'backend_test_data', 'Manual_Test_RA.xlsx'),
    ];

    for (const filePath of legacyFiles) {
      if (!fs.existsSync(filePath)) continue;
      const buf = fs.readFileSync(filePath);
      const parsed = parseBoqWorkbook(buf, ProjectType.ROADS);
      expect(parsed.items.length).toBeGreaterThan(0);
    }
  });
});
