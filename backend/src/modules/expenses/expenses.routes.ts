import { Router } from 'express';
import { z } from 'zod';
import { ExpenseType, PaymentStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { authenticate } from '../../middleware/authenticate';
import { authorize, requireProjectScope } from '../../middleware/rbac';
import { validateBoqItemsInProject } from '../../middleware/projectScopeValidation';
import { recordAuditLog } from '../../middleware/audit';
import { validate } from '../../middleware/validate';
import { PERMISSIONS } from '../auth/permissions';

const router = Router();

const createExpenseSchema = z.object({
  boqItemId: z.string().uuid().optional().nullable(),
  vendorId: z.string().uuid().optional().nullable(),
  materialId: z.string().uuid().optional().nullable(),
  expenseType: z.enum([
    'MATERIAL',
    'MANPOWER',
    'MACHINERY',
    'MOVEMENT',
    'LAB_TESTING',
    'CAMP_OVERHEAD',
    'SUBCONTRACT',
    'MISC',
  ]),
  category: z.string().min(2).max(100),
  description: z.string().max(400).optional().nullable(),
  quantity: z.coerce.number().min(0).optional().nullable(),
  unit: z.string().max(20).optional().nullable(),
  taxableAmount: z.coerce.number().min(0).optional().nullable(),
  gstRate: z.coerce.number().min(0).max(100).optional().nullable(),
  gstAmount: z.coerce.number().min(0).optional().nullable(),
  amount: z.coerce.number().positive(),
  expenseDate: z.string(),
  dueDate: z.string().optional().nullable(),
  invoiceNumber: z.string().max(100).optional().nullable(),
  paymentStatus: z.enum(['PENDING', 'PAID', 'PARTIAL']).default('PENDING'),
});

// GET /api/expenses/projects/:projectId
router.get(
  '/projects/:projectId',
  authenticate,
  authorize(PERMISSIONS.EXPENSE_READ),
  requireProjectScope('projectId'),
  async (req, res) => {
    const projectId = req.params.projectId;
    const [project, expenses] = await Promise.all([
      prisma.project.findUnique({
        where: { id: projectId },
        select: { plannedBudget: true, contractValue: true },
      }),
      prisma.projectExpense.findMany({
        where: { projectId },
        orderBy: { expenseDate: 'desc' },
        include: {
          boqItem: { select: { itemCode: true, description: true } },
          vendor: { select: { id: true, vendorCode: true, name: true, vendorType: true } },
          material: { select: { id: true, code: true, name: true, unit: true, category: true } },
        },
      }),
    ]);

    let totalAmount = 0;
    let pendingDues = 0;
    let paidAmount = 0;
    const byType: Record<string, number> = {};
    const vendorDuesMap = new Map<string, { vendorName: string; pendingAmount: number }>();

    for (const e of expenses) {
      const amt = Number(e.amount);
      totalAmount += amt;
      byType[e.expenseType] = Math.round(((byType[e.expenseType] || 0) + amt) * 100) / 100;
      if (e.paymentStatus === PaymentStatus.PAID) {
        paidAmount += amt;
      } else {
        pendingDues += amt;
        if (e.vendor) {
          const prev = vendorDuesMap.get(e.vendor.id) || {
            vendorName: e.vendor.name,
            pendingAmount: 0,
          };
          prev.pendingAmount = Math.round((prev.pendingAmount + amt) * 100) / 100;
          vendorDuesMap.set(e.vendor.id, prev);
        }
      }
    }

    const plannedBudget = Number(project?.plannedBudget || 0);
    const budgetOverrun = Math.max(0, Math.round((totalAmount - plannedBudget) * 100) / 100);

    res.json({
      success: true,
      summary: {
        totalAmount: Math.round(totalAmount * 100) / 100,
        paidAmount: Math.round(paidAmount * 100) / 100,
        pendingDues: Math.round(pendingDues * 100) / 100,
        plannedBudget,
        budgetOverrun,
        isOverBudget: plannedBudget > 0 && totalAmount > plannedBudget,
        byType,
        vendorDues: Array.from(vendorDuesMap.entries()).map(([vendorId, val]) => ({
          vendorId,
          ...val,
        })),
      },
      data: expenses,
    });
  }
);

// POST /api/expenses/projects/:projectId
router.post(
  '/projects/:projectId',
  authenticate,
  authorize(PERMISSIONS.EXPENSE_WRITE),
  requireProjectScope('projectId'),
  validate({ body: createExpenseSchema }),
  async (req, res) => {
    const projectId = req.params.projectId;
    const body = req.body as z.infer<typeof createExpenseSchema>;

    const boqCheck = await validateBoqItemsInProject(projectId, [body.boqItemId]);
    if (!boqCheck.valid) {
      res.status(400).json({ success: false, error: boqCheck.error });
      return;
    }

    if (body.vendorId) {
      const vendor = await prisma.vendor.findFirst({
        where: { id: body.vendorId, isActive: true, OR: [{ projectId }, { projectId: null }] },
        select: { id: true },
      });
      if (!vendor) {
        res.status(400).json({ success: false, error: 'Selected vendor does not belong to this project or is inactive.' });
        return;
      }
    }

    if (body.materialId) {
      const material = await prisma.material.findFirst({
        where: { id: body.materialId, isActive: true, OR: [{ projectId }, { projectId: null }] },
        select: { id: true },
      });
      if (!material) {
        res.status(400).json({ success: false, error: 'Selected material is inactive or out of project scope.' });
        return;
      }
    }

    const expense = await prisma.projectExpense.create({
      data: {
        projectId,
        boqItemId: body.boqItemId || null,
        vendorId: body.vendorId || null,
        materialId: body.materialId || null,
        expenseType: body.expenseType as ExpenseType,
        category: body.category,
        description: body.description || null,
        quantity: body.quantity ?? null,
        unit: body.unit || null,
        taxableAmount: body.taxableAmount ?? null,
        gstRate: body.gstRate ?? null,
        gstAmount: body.gstAmount ?? null,
        amount: body.amount,
        expenseDate: new Date(body.expenseDate),
        dueDate: body.dueDate ? new Date(body.dueDate) : null,
        invoiceNumber: body.invoiceNumber || null,
        paymentStatus: body.paymentStatus as PaymentStatus,
        recordedById: req.auth!.userId,
      },
      include: {
        boqItem: { select: { itemCode: true, description: true } },
        vendor: { select: { id: true, vendorCode: true, name: true, vendorType: true } },
        material: { select: { id: true, code: true, name: true, unit: true, category: true } },
      },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'EXPENSE_CREATE',
      resourceType: 'ProjectExpense',
      resourceId: expense.id,
      status: 'SUCCESS',
      req,
      metadata: { expenseType: body.expenseType, amount: body.amount },
    });

    res.status(201).json({ success: true, data: expense });
  }
);

// PATCH /api/expenses/projects/:projectId/:expenseId/payment
router.patch(
  '/projects/:projectId/:expenseId/payment',
  authenticate,
  authorize(PERMISSIONS.EXPENSE_WRITE),
  requireProjectScope('projectId'),
  validate({ body: z.object({ paymentStatus: z.enum(['PENDING', 'PARTIAL', 'PAID']) }) }),
  async (req, res) => {
    const { projectId, expenseId } = req.params;
    const existing = await prisma.projectExpense.findFirst({ where: { id: expenseId, projectId } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Expense not found.' });
      return;
    }

    const updated = await prisma.projectExpense.update({
      where: { id: expenseId },
      data: { paymentStatus: req.body.paymentStatus as PaymentStatus },
    });

    await recordAuditLog({
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      projectId,
      action: 'EXPENSE_PAYMENT_UPDATE',
      resourceType: 'ProjectExpense',
      resourceId: expenseId,
      status: 'SUCCESS',
      req,
    });

    res.json({ success: true, data: updated });
  }
);

export default router;
