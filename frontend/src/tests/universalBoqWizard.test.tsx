import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import '../i18n';
import { UniversalBoqWizard } from '../features/boq/UniversalBoqWizard';
import { api } from '../api/client';

vi.mock('../api/client', () => ({
  api: {
    post: vi.fn(),
    patch: vi.fn(),
    get: vi.fn(),
  },
}));

describe('UniversalBoqWizard — 9-Step Import UI & Accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('walks through Scan -> Classify -> Map -> Custom -> Links -> Validate -> Diff & Commit cleanly with zero axe violations', async () => {
    const mockedPost = vi.mocked(api.post);
    const mockedPatch = vi.mocked(api.patch);
    const mockedGet = vi.mocked(api.get);
    const onCommitted = vi.fn();

    const pipelinePayload = {
      classifications: [
        {
          tableId: 'BOQ::T1',
          sheetName: 'BOQ',
          category: 'MAIN_BOQ',
          confidence: 0.92,
          includeAsBoqItems: true,
          includeAsSchedule: false,
          isNonBoq: false,
          evidence: ['Contains all 4 core BOQ columns'],
        },
      ],
      mappings: [
        {
          tableId: 'BOQ::T1',
          sheetName: 'BOQ',
          headerRowIdx: 0,
          hasConflicts: false,
          missingRequiredFields: [],
          columns: [
            { colIndex: 0, header: 'Work Item', targetField: 'description', status: 'HIGH_CONFIDENCE', confidence: 0.96, inferredType: 'text', sampleValues: ['Excavation'], evidence: [] },
            { colIndex: 1, header: 'Pier No', targetField: null, status: 'UNKNOWN', confidence: 0, inferredType: 'text', sampleValues: ['P-01'], evidence: [] },
          ],
        },
      ],
      customFields: [
        {
          tableId: 'BOQ::T1',
          sheetName: 'BOQ',
          colIndex: 1,
          fieldKey: 'pier_no',
          displayName: 'Pier No',
          sourceColumn: 'Pier No',
          dataType: 'TEXT',
          category: 'LOCATION',
          allowedAnalytics: 'GROUP_BY',
          preserve: true,
          sampleValues: ['P-01'],
          invalidCount: 0,
        },
      ],
      relationships: [],
      validation: {
        items: [
          {
            rowKey: 'BOQ::T1::R2',
            sheetName: 'BOQ',
            rowNumber: 2,
            sectionName: 'General Scope',
            itemCode: 'ITEM-1',
            externalItemCode: 'ITEM-1',
            description: 'Excavation',
            rawUnit: 'cum',
            unit: 'cum',
            plannedQuantity: 100,
            unitRate: 260,
            suppliedAmount: 26000,
            calculatedAmount: 26000,
            plannedAmount: 26000,
            pricingType: 'UNIT_RATE',
            isNonBoq: false,
            validationStatus: 'VALID',
            excluded: false,
            issues: [],
          },
        ],
        summary: {
          totalRows: 1,
          validRows: 1,
          warningRows: 0,
          reviewRows: 0,
          invalidRows: 0,
          excludedRows: 0,
          totalContractPlannedAmount: 26000,
          totalNonBoqAmount: 0,
          hasBlockingErrors: false,
          hasAmbiguities: false,
        },
      },
    };

    mockedPost.mockImplementation(async (url: string) => {
      if (url.includes('/imports/scan')) {
        return {
          data: {
            data: {
              batch: { id: 'batch-1', fileName: 'Contractor.xlsx', status: 'SCANNED' },
              duplicateUploadWarning: null,
              scan: {
                sheetCount: 1,
                worksheets: [
                  {
                    sheetName: 'BOQ',
                    isHidden: false,
                    isEmpty: false,
                    dimensionsRef: 'A1:F5',
                    mergeCount: 0,
                    formulaCount: 0,
                    formulaErrorCount: 0,
                    missingCachedFormulaCount: 0,
                    tables: [{ tableId: 'BOQ::T1', headerRowNumber: 1, dataRowCount: 1 }],
                  },
                ],
              },
              ...pipelinePayload,
            },
          },
        };
      }
      return {
        data: {
          version: { id: 'ver-1', versionNumber: 1 },
          report: {
            versionNumber: 1,
            versionStatus: 'BASELINE_LOCKED',
            itemsCreated: 1,
            sectionsCreated: 1,
            customFieldsRegistered: 1,
            schedulePeriodsCreated: 6,
          },
        },
      };
    });
    mockedPatch.mockResolvedValue({ data: { data: { batch: { id: 'batch-1', status: 'VALIDATED' }, ...pipelinePayload } } });
    mockedGet.mockResolvedValue({
      data: {
        data: {
          baseVersionNumber: null,
          baseIsBaseline: false,
          addedCount: 1,
          removedCount: 0,
          changedCount: 0,
          unchangedCount: 0,
          ambiguousCount: 0,
          previousTotalAmount: 0,
          newTotalAmount: 26000,
          amountDelta: 26000,
        },
      },
    });

    const { container } = render(
      <UniversalBoqWizard
        projectId="proj-1"
        projectName="Test Road"
        contracts={[{ id: 'cnt-1', contractType: 'MAIN', contractNumber: 'WO-1' }]}
        hasBaseline={false}
        existingVersionCount={0}
        onCommitted={onCommitted}
      />
    );

    const fileInput = container.querySelector('#ubiq-file-input') as HTMLInputElement;
    const f = new File(['dummy'], 'Contractor.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(fileInput, { target: { files: [f] } });

    await waitFor(() => expect(screen.getByText(/Scan Results/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Classify Sheets/i }));
    await waitFor(() => expect(screen.getByText(/Worksheet \/ Table Classification/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Save & Map Fields/i }));
    await waitFor(() => expect(screen.getByText(/Field Mapping/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Review Custom Fields/i }));
    await waitFor(() => expect(screen.getByText(/Unfamiliar Custom Fields/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Review Relationships/i }));
    await waitFor(() => expect(screen.getByText(/Multi-Sheet Relationships/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Run Validation/i }));
    await waitFor(() => expect(screen.getByText(/Validation Preview/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Review Version Diff & Confirm/i }));
    await waitFor(() => expect(screen.getByText(/Confirm Version & Commit/i)).toBeInTheDocument());

    // Commit disabled until user explicitly confirms
    const commitBtn = screen.getByRole('button', { name: /Commit BOQ Version/i });
    expect(commitBtn).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I confirm these mappings/i));
    expect(commitBtn).not.toBeDisabled();
    fireEvent.click(commitBtn);

    await waitFor(() => expect(screen.getByText(/BOQ Import Committed/i)).toBeInTheDocument());
    expect(onCommitted).toHaveBeenCalledWith('ver-1');

    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });

  it('supports Step 7 inline Edit, Save & Approve, Mark All Reviewed, prevents blind-approving BLOCKING rows, and passes axe a11y', async () => {
    const mockedPost = vi.mocked(api.post);
    const mockedPatch = vi.mocked(api.patch);

    const baseItems = [
      {
        rowKey: 'BOQ::T1::R2',
        sheetName: 'BOQ',
        rowNumber: 2,
        sectionName: 'PAINTING',
        itemCode: 'ITEM-1.01',
        externalItemCode: 'ITEM-1.01',
        description: 'Wall emulsion paint',
        rawUnit: 'Set',
        unit: 'Set',
        plannedQuantity: 10,
        unitRate: 0,
        suppliedAmount: 0,
        calculatedAmount: 0,
        plannedAmount: 0,
        pricingType: 'UNIT_RATE',
        isNonBoq: false,
        validationStatus: 'REQUIRES_REVIEW' as const,
        reviewed: false,
        excluded: false,
        issues: [{ code: 'UNPRICED_TENDER_ITEM', message: 'Rate is blank.', status: 'WARNING' }],
      },
      {
        rowKey: 'BOQ::T1::R3',
        sheetName: 'BOQ',
        rowNumber: 3,
        sectionName: 'CIVIL',
        itemCode: 'BAD-1',
        externalItemCode: 'BAD-1',
        description: 'Broken negative row',
        rawUnit: 'cum',
        unit: 'cum',
        plannedQuantity: -5,
        unitRate: 200,
        suppliedAmount: -1000,
        calculatedAmount: -1000,
        plannedAmount: -1000,
        pricingType: 'UNIT_RATE',
        isNonBoq: false,
        validationStatus: 'INVALID' as const,
        reviewed: false,
        excluded: false,
        issues: [{ code: 'NEGATIVE_VALUE', message: 'Negative qty not allowed.', status: 'INVALID' }],
      },
    ];

    const makePayload = (
      items: Array<
        Omit<(typeof baseItems)[number], 'validationStatus'> & {
          validationStatus: 'VALID' | 'WARNING' | 'REQUIRES_REVIEW' | 'INVALID';
        }
      >
    ) => {
      const active = items.filter((i) => !i.excluded);
      return {
        classifications: [
          { tableId: 'BOQ::T1', sheetName: 'BOQ', category: 'MAIN_BOQ', confidence: 0.95, includeAsBoqItems: true, includeAsSchedule: false, isNonBoq: false, evidence: [] },
        ],
        mappings: [
          { tableId: 'BOQ::T1', sheetName: 'BOQ', headerRowIdx: 0, hasConflicts: false, missingRequiredFields: [], columns: [] },
        ],
        customFields: [],
        relationships: [],
        validation: {
          items,
          summary: {
            totalRows: items.length,
            validRows: active.filter((i) => i.validationStatus === 'VALID').length,
            warningRows: active.filter((i) => i.validationStatus === 'WARNING').length,
            reviewRows: active.filter((i) => i.validationStatus === 'REQUIRES_REVIEW').length,
            reviewedRows: active.filter((i) => i.reviewed).length,
            invalidRows: active.filter((i) => i.validationStatus === 'INVALID').length,
            excludedRows: items.length - active.length,
            totalContractPlannedAmount: active.reduce((s, i) => s + i.plannedAmount, 0),
            totalNonBoqAmount: 0,
            hasBlockingErrors: active.some((i) => i.validationStatus === 'INVALID'),
            hasAmbiguities: active.some((i) => i.validationStatus === 'REQUIRES_REVIEW'),
          },
        },
      };
    };

    mockedPost.mockResolvedValue({
      data: {
        data: {
          batch: { id: 'batch-2', fileName: 'Tender.xls', status: 'SCANNED' },
          duplicateUploadWarning: null,
          scan: {
            sheetCount: 1,
            worksheets: [
              { sheetName: 'BOQ', isHidden: false, isEmpty: false, dimensionsRef: 'A1:F3', mergeCount: 0, formulaCount: 0, formulaErrorCount: 0, missingCachedFormulaCount: 0, tables: [{ tableId: 'BOQ::T1', headerRowNumber: 1, dataRowCount: 2 }] },
            ],
          },
          ...makePayload(baseItems),
        },
      },
    });

    mockedPatch.mockImplementation(async (_url: string, body: any) => {
      const ovs = new Map<string, any>((body.rowOverrides || []).map((o: any) => [o.rowKey, o]));
      const nextItems = baseItems.map((it) => {
        const ov = ovs.get(it.rowKey);
        if (!ov) return it;
        const qty = ov.plannedQuantity ?? it.plannedQuantity;
        const rate = ov.unitRate ?? it.unitRate;
        const unit = ov.unit ?? it.unit;
        const isInvalid = qty < 0 || rate < 0;
        const reviewed = Boolean(ov.reviewed) && !isInvalid;
        return {
          ...it,
          unit,
          plannedQuantity: qty,
          unitRate: rate,
          plannedAmount: qty * rate,
          calculatedAmount: qty * rate,
          excluded: Boolean(ov.excluded),
          reviewed,
          validationStatus: isInvalid ? ('INVALID' as const) : reviewed ? ('VALID' as const) : it.validationStatus,
        };
      });
      return { data: { data: { batch: { id: 'batch-2', status: 'VALIDATED' }, ...makePayload(nextItems) } } };
    });

    const { container } = render(
      <UniversalBoqWizard
        projectId="proj-1"
        projectName="Hospital Renovation"
        contracts={[]}
        hasBaseline={false}
        existingVersionCount={0}
        onCommitted={vi.fn()}
      />
    );

    const fileInput = container.querySelector('#ubiq-file-input') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(['dummy'], 'Tender.xls', { type: 'application/vnd.ms-excel' })] },
    });

    await waitFor(() => expect(screen.getByText(/Scan Results/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Classify Sheets/i }));
    await waitFor(() => expect(screen.getByText(/Worksheet \/ Table Classification/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Save & Map Fields/i }));
    await waitFor(() => expect(screen.getByText(/Field Mapping/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Review Custom Fields/i }));
    await waitFor(() => expect(screen.getByText(/Unfamiliar Custom Fields/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Review Relationships/i }));
    await waitFor(() => expect(screen.getByText(/Multi-Sheet Relationships/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Run Validation/i }));
    await waitFor(() => expect(screen.getByText(/Validation Preview/i)).toBeInTheDocument());

    // BLOCKING row must NOT expose an Approve button; Step 8 button must stay disabled!
    expect(screen.queryByRole('button', { name: /Approve row BAD-1/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Review Version Diff & Confirm/i })).toBeDisabled();

    // Mark All Reviewed marks only ITEM-1.01 (never BAD-1!)
    fireEvent.click(screen.getByRole('button', { name: /Mark All Reviewed/i }));
    await waitFor(() => expect(screen.getByText('REVIEWED')).toBeInTheDocument());
    expect(screen.getAllByText('BLOCKING').length).toBeGreaterThanOrEqual(2); // filter chip + row badge
    expect(screen.getByRole('button', { name: /Review Version Diff & Confirm/i })).toBeDisabled();

    // Clear Reviewed resets back to REVIEW
    fireEvent.click(screen.getByRole('button', { name: /Clear Reviewed/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Mark All Reviewed/i })).toBeInTheDocument());

    // Edit ITEM-1.01 rate to 250 and unit to nos, check a11y with editor open, Save & Approve
    fireEvent.click(screen.getByRole('button', { name: /Edit row ITEM-1.01/i }));
    const axeResults = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(axeResults.violations).toEqual([]);

    fireEvent.change(screen.getByLabelText(/Unit \(IS 1200\)/i), { target: { value: 'nos' } });
    fireEvent.change(screen.getByLabelText(/Unit Rate/i), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: /Save & Approve/i }));
    await waitFor(() => expect(screen.getByText('REVIEWED')).toBeInTheDocument());
    expect(screen.getByText('₹2,500')).toBeInTheDocument();

    // Fix BAD-1 negative quantity to 5 and Save & Approve -> unlocks Step 8!
    fireEvent.click(screen.getByRole('button', { name: /Edit row BAD-1/i }));
    fireEvent.change(screen.getByLabelText(/Quantity/i), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /Save & Approve/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Review Version Diff & Confirm/i })).not.toBeDisabled()
    );
    expect(screen.getByText('₹3,500')).toBeInTheDocument();
  });
});
