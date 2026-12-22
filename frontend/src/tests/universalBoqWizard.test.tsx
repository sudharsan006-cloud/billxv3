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
});
