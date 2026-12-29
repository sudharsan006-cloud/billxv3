import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

export interface RaBillExportPayload {
  raCode: string;
  raNumber: number;
  stage: string;
  billPeriodFrom: Date;
  billPeriodTo: Date;
  project: {
    code: string;
    name: string;
    clientName?: string | null;
    contractNumber?: string | null;
    projectLead?: string | null;
    contactMobile?: string | null;
    contactEmail?: string | null;
    workOrderNumber?: string | null;
  };
  contract: {
    contractNumber?: string | null;
    organization: { name: string };
  };
  basicUptoPrev: number;
  basicThisBill: number;
  basicUptoDate: number;
  escalationAmount: number;
  extraItemsAmount: number;
  taxMode: string;
  sgstPct: number;
  cgstPct: number;
  igstPct: number;
  sgstAmount: number;
  cgstAmount: number;
  igstAmount: number;
  grossAmount: number;
  retentionPct: number;
  retentionBase: string;
  retentionAmount: number;
  tdsPct: number;
  tdsAmount: number;
  labourCessPct: number;
  labourCessAmount: number;
  advanceRecovery: number;
  otherDeductions: number;
  totalDeductions: number;
  netPayable: number;
  certifiedAmount: number;
  paidAmount: number;
  items: Array<{
    itemCode: string;
    description: string;
    unit: string;
    plannedQuantity: number;
    unitRate: number;
    qtyUptoPrev: number;
    qtyThisBill: number;
    qtyUptoDate: number;
    qtyBalance: number;
    amtUptoPrev: number;
    amtThisBill: number;
    amtUptoDate: number;
  }>;
}

export async function generateAbstractTemplateExcel(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Abstract');
  ws.addRow(['BILLX V3 — RA BILL ABSTRACT TEMPLATE']);
  ws.addRow(['Project Code', '', 'Contract No', '']);
  ws.addRow(['RA Bill No', 'RA-01', 'Period', 'YYYY-MM-DD to YYYY-MM-DD']);
  ws.addRow([]);
  ws.addRow(['Particulars', 'Upto Previous (INR)', 'This Bill (INR)', 'Upto Date (INR)']);
  ws.addRow(['Basic BOQ Work Done', 0, 0, { formula: 'B6+C6', result: 0 }]);
  ws.addRow(['Escalation Amount', 0, 0, { formula: 'B7+C7', result: 0 }]);
  ws.addRow(['Extra / Non-BOQ Items', 0, 0, { formula: 'B8+C8', result: 0 }]);
  ws.addRow(['Taxable Value', { formula: 'SUM(B6:B8)', result: 0 }, { formula: 'SUM(C6:C8)', result: 0 }, { formula: 'SUM(D6:D8)', result: 0 }]);
  ws.addRow(['SGST @ 9%', 0, { formula: 'C9*0.09', result: 0 }, { formula: 'D9*0.09', result: 0 }]);
  ws.addRow(['CGST @ 9%', 0, { formula: 'C9*0.09', result: 0 }, { formula: 'D9*0.09', result: 0 }]);
  ws.addRow(['Gross Amount', 0, { formula: 'C9+C10+C11', result: 0 }, { formula: 'D9+D10+D11', result: 0 }]);
  ws.addRow(['Less: Retention @ 5%', 0, { formula: 'C12*0.05', result: 0 }, 0]);
  ws.addRow(['Less: TDS @ 2%', 0, { formula: 'C9*0.02', result: 0 }, 0]);
  ws.addRow(['Less: Labour Cess @ 1%', 0, { formula: 'C9*0.01', result: 0 }, 0]);
  ws.addRow(['Less: Advance Recovery / Other', 0, 0, 0]);
  ws.addRow(['Net Payable', 0, { formula: 'C12-SUM(C13:C16)', result: 0 }, 0]);

  ws.columns = [{ width: 32 }, { width: 20 }, { width: 20 }, { width: 20 }];
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function generateRaBillExcel(bill: RaBillExportPayload): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BillX V3';

  const wsAbs = wb.addWorksheet('Abstract');
  wsAbs.getCell('A1').value = `RUNNING ACCOUNT BILL — ${bill.raCode} (${bill.stage})`;
  wsAbs.getCell('A1').font = { bold: true, size: 14 };
  wsAbs.addRow(['Project', `${bill.project.code} — ${bill.project.name}`]);
  wsAbs.addRow(['Contract Number', bill.project.contractNumber ?? bill.contract.contractNumber ?? bill.project.workOrderNumber ?? '—']);
  wsAbs.addRow(['Client', bill.project.clientName ?? '—']);
  wsAbs.addRow(['Project Lead', bill.project.projectLead ?? '—']);
  wsAbs.addRow([
    'Contact',
    [bill.project.contactMobile, bill.project.contactEmail].filter(Boolean).join(' · ') || '—',
  ]);
  wsAbs.addRow(['Contractor', bill.contract.organization.name]);
  wsAbs.addRow(['Period', `${bill.billPeriodFrom.toISOString().slice(0, 10)} to ${bill.billPeriodTo.toISOString().slice(0, 10)}`]);
  wsAbs.addRow([]);
  wsAbs.addRow(['Particulars', 'Upto Previous', 'This Bill', 'Upto Date']);
  wsAbs.addRow(['Basic BOQ Value', bill.basicUptoPrev, bill.basicThisBill, bill.basicUptoDate]);
  wsAbs.addRow(['Escalation', 0, bill.escalationAmount, bill.escalationAmount]);
  wsAbs.addRow(['Extra / Non-BOQ Items', 0, bill.extraItemsAmount, bill.extraItemsAmount]);
  if (bill.taxMode === 'INTRA_STATE') {
    wsAbs.addRow([`SGST @ ${bill.sgstPct}%`, 0, bill.sgstAmount, bill.sgstAmount]);
    wsAbs.addRow([`CGST @ ${bill.cgstPct}%`, 0, bill.cgstAmount, bill.cgstAmount]);
  } else {
    wsAbs.addRow([`IGST @ ${bill.igstPct}%`, 0, bill.igstAmount, bill.igstAmount]);
  }
  wsAbs.addRow(['Gross Amount', 0, bill.grossAmount, bill.grossAmount]);
  wsAbs.addRow([`Retention @ ${bill.retentionPct}% (${bill.retentionBase})`, 0, -bill.retentionAmount, 0]);
  wsAbs.addRow([`TDS @ ${bill.tdsPct}%`, 0, -bill.tdsAmount, 0]);
  wsAbs.addRow([`Labour Cess @ ${bill.labourCessPct}%`, 0, -bill.labourCessAmount, 0]);
  wsAbs.addRow(['Advance Recovery', 0, -bill.advanceRecovery, 0]);
  wsAbs.addRow(['Other Deductions', 0, -bill.otherDeductions, 0]);
  wsAbs.addRow(['NET PAYABLE', 0, bill.netPayable, 0]);
  wsAbs.columns = [{ width: 34 }, { width: 18 }, { width: 18 }, { width: 18 }];

  const wsBoq = wb.addWorksheet('BOQ_Items');
  wsBoq.addRow([
    'Item Code',
    'Description',
    'Unit',
    'Planned Qty',
    'Rate',
    'Qty Upto Prev',
    'Qty This Bill',
    'Qty Upto Date',
    'Balance Qty',
    'Amt This Bill',
    'Amt Upto Date',
  ]);
  for (const item of bill.items) {
    wsBoq.addRow([
      item.itemCode,
      item.description,
      item.unit,
      item.plannedQuantity,
      item.unitRate,
      item.qtyUptoPrev,
      item.qtyThisBill,
      item.qtyUptoDate,
      item.qtyBalance,
      item.amtThisBill,
      item.amtUptoDate,
    ]);
  }
  wsBoq.columns = [
    { width: 14 },
    { width: 42 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 16 },
    { width: 16 },
  ];

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function generateRaBillPdf(bill: RaBillExportPayload): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fmt = (n: number) =>
      `INR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    doc.fontSize(16).font('Helvetica-Bold').text(`BillX V3 — Running Account Bill (${bill.raCode})`);
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica');
    doc.text(`Project: ${bill.project.code} — ${bill.project.name}`);
    const contractNo = bill.project.contractNumber ?? bill.contract.contractNumber ?? bill.project.workOrderNumber;
    if (contractNo || bill.project.clientName) {
      doc.text(
        [
          contractNo ? `Contract No: ${contractNo}` : null,
          bill.project.clientName ? `Client: ${bill.project.clientName}` : null,
        ]
          .filter(Boolean)
          .join('    |    ')
      );
    }
    if (bill.project.projectLead || bill.project.contactMobile || bill.project.contactEmail) {
      doc.text(
        [
          bill.project.projectLead ? `Project Lead: ${bill.project.projectLead}` : null,
          bill.project.contactMobile ? `Mobile: ${bill.project.contactMobile}` : null,
          bill.project.contactEmail ? `Email: ${bill.project.contactEmail}` : null,
        ]
          .filter(Boolean)
          .join('    |    ')
      );
    }
    doc.text(`Contractor: ${bill.contract.organization.name}    |    Stage: ${bill.stage}`);
    doc.text(
      `Bill Period: ${bill.billPeriodFrom.toISOString().slice(0, 10)} to ${bill.billPeriodTo
        .toISOString()
        .slice(0, 10)}`
    );
    doc.moveDown(1);

    doc.fontSize(12).font('Helvetica-Bold').text('Abstract Financial Summary');
    doc.moveDown(0.4);
    const rows: Array<[string, string]> = [
      ['Basic Work Done (This Bill)', fmt(bill.basicThisBill)],
      ['Basic Work Done (Upto Date)', fmt(bill.basicUptoDate)],
      ['Escalation Amount', fmt(bill.escalationAmount)],
      ['Extra / Non-BOQ Items', fmt(bill.extraItemsAmount)],
      ...(bill.taxMode === 'INTRA_STATE'
        ? ([
            [`SGST @ ${bill.sgstPct}%`, fmt(bill.sgstAmount)],
            [`CGST @ ${bill.cgstPct}%`, fmt(bill.cgstAmount)],
          ] as Array<[string, string]>)
        : ([[`IGST @ ${bill.igstPct}%`, fmt(bill.igstAmount)]] as Array<[string, string]>)),
      ['Gross Amount', fmt(bill.grossAmount)],
      [`Less: Retention @ ${bill.retentionPct}% (${bill.retentionBase})`, `- ${fmt(bill.retentionAmount)}`],
      [`Less: TDS @ ${bill.tdsPct}%`, `- ${fmt(bill.tdsAmount)}`],
      [`Less: Labour Cess @ ${bill.labourCessPct}%`, `- ${fmt(bill.labourCessAmount)}`],
      ['Less: Advance Recovery', `- ${fmt(bill.advanceRecovery)}`],
      ['Less: Other Deductions', `- ${fmt(bill.otherDeductions)}`],
      ['NET PAYABLE', fmt(bill.netPayable)],
    ];

    doc.fontSize(10).font('Helvetica');
    for (const [label, val] of rows) {
      const y = doc.y;
      const isBold = label === 'Gross Amount' || label === 'NET PAYABLE';
      doc.font(isBold ? 'Helvetica-Bold' : 'Helvetica');
      doc.text(label, 40, y, { width: 320 });
      doc.text(val, 360, y, { width: 190, align: 'right' });
      doc.moveDown(0.35);
    }

    doc.moveDown(1);
    doc.fontSize(12).font('Helvetica-Bold').text(`Bill Line Items (${bill.items.length})`);
    doc.moveDown(0.4);
    doc.fontSize(9).font('Helvetica');
    for (const item of bill.items.slice(0, 35)) {
      doc.text(
        `${item.itemCode} | ${item.description.slice(0, 48)} | This Bill: ${item.qtyThisBill} ${item.unit} @ ${item.unitRate} = ${fmt(item.amtThisBill)}`
      );
      doc.moveDown(0.2);
    }

    doc.end();
  });
}
