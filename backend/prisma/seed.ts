import bcrypt from 'bcryptjs';
import {
  ContractType,
  EquipmentStatus,
  LocationType,
  OrgType,
  OwnershipType,
  PrismaClient,
  ProjectStatus,
  ProjectType,
  ReportStatus,
  SchedulePeriodType,
  StockMovementType,
  UserRole,
} from '@prisma/client';
import { STANDARD_WORK_CATALOG } from '../src/modules/boq/catalogData';

const prisma = new PrismaClient();

async function seed() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PROD_SEED !== 'true') {
    throw new Error('Refusing to run dev seed in production without ALLOW_PROD_SEED=true');
  }

  console.log('Seeding BillX V3 catalog & baseline users...');

  // 1. Seed CPWD / DSR Work Catalog (idempotent upsert)
  for (const item of STANDARD_WORK_CATALOG) {
    await prisma.standardWorkCatalog.upsert({
      where: {
        projectType_dsrCode: {
          projectType: item.projectType,
          dsrCode: item.dsrCode,
        },
      },
      update: {
        sectionName: item.sectionName,
        description: item.description,
        descriptionTa: item.descriptionTa,
        unit: item.unit,
        defaultRate: item.defaultRate,
      },
      create: item,
    });
  }

  // 2. Organizations
  const mainOrg = await prisma.organization.upsert({
    where: { id: '10000000-0000-0000-0000-000000000001' },
    update: {},
    create: {
      id: '10000000-0000-0000-0000-000000000001',
      name: 'BillX Infra Constructions Pvt Ltd',
      orgType: OrgType.MAIN_CONTRACTOR,
      gstNumber: '33AABCB1234P1ZR',
      contactPerson: 'Rajesh Kumar',
      contactEmail: 'admin@billxv3.com',
    },
  });

  const ownerOrg = await prisma.organization.upsert({
    where: { id: '10000000-0000-0000-0000-000000000002' },
    update: {},
    create: {
      id: '10000000-0000-0000-0000-000000000002',
      name: 'State Highways & Infra Capital',
      orgType: OrgType.OWNER,
      contactPerson: 'Venkat Subramanian',
      contactEmail: 'investor@billxv3.com',
    },
  });

  const passwordHash = await bcrypt.hash('Password@123', 12);

  // 3. Role-diverse users
  const usersToSeed = [
    {
      id: '20000000-0000-0000-0000-000000000001',
      name: 'System Admin',
      email: 'admin@billxv3.com',
      role: UserRole.ADMIN,
      organizationId: mainOrg.id,
      preferredLanguage: 'en',
    },
    {
      id: '20000000-0000-0000-0000-000000000002',
      name: 'Arun Project Manager',
      email: 'pm@billxv3.com',
      role: UserRole.PROJECT_MANAGER,
      organizationId: mainOrg.id,
      preferredLanguage: 'en',
    },
    {
      id: '20000000-0000-0000-0000-000000000003',
      name: 'Karthik Site Engineer',
      email: 'engineer@billxv3.com',
      role: UserRole.SITE_ENGINEER,
      organizationId: mainOrg.id,
      preferredLanguage: 'ta',
    },
    {
      id: '20000000-0000-0000-0000-000000000004',
      name: 'Meenakshi Investor',
      email: 'investor@billxv3.com',
      role: UserRole.INVESTOR,
      organizationId: ownerOrg.id,
      preferredLanguage: 'en',
    },
    {
      id: '20000000-0000-0000-0000-000000000005',
      name: 'Senthil Storekeeper',
      email: 'storekeeper@billxv3.com',
      role: UserRole.STOREKEEPER,
      organizationId: mainOrg.id,
      preferredLanguage: 'en',
    },
    {
      id: '20000000-0000-0000-0000-000000000006',
      name: 'Lakshmi Finance',
      email: 'finance@billxv3.com',
      role: UserRole.FINANCIER,
      organizationId: mainOrg.id,
      preferredLanguage: 'en',
    },
  ];

  for (const u of usersToSeed) {
    await prisma.user.upsert({
      where: { email: u.email },
      update: {},
      create: { ...u, passwordHash },
    });
  }

  // 4. Sample Demo Project
  const project = await prisma.project.upsert({
    where: { code: 'NH-45-BYPASS' },
    update: {},
    create: {
      id: '30000000-0000-0000-0000-000000000001',
      code: 'NH-45-BYPASS',
      name: 'NH-45 Bypass Four-Laning & Culvert Works',
      projectType: ProjectType.ROADS,
      location: 'Tiruchirappalli, Tamil Nadu',
      clientName: 'State Highways Department',
      workOrderNumber: 'WO/TN/2026/108',
      contractValue: 25000000,
      plannedProfit: 3750000,
      plannedBudget: 21250000,
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-12-31'),
      status: ProjectStatus.ONGOING,
      createdById: '20000000-0000-0000-0000-000000000001',
      billingConfig: { create: {} },
    },
  });

  // Assign PM, Engineer, and Investor to sample project
  for (const u of usersToSeed.slice(1, 4)) {
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: project.id, userId: u.id } },
      update: {},
      create: { projectId: project.id, userId: u.id, roleInProject: u.role },
    });
  }

  // 5. Second Demo Project (Buildings) so Top Workspace Project Switcher switches cleanly
  const projectBldg = await prisma.project.upsert({
    where: { code: 'MED-BLD-02' },
    update: {},
    create: {
      id: '30000000-0000-0000-0000-000000000002',
      code: 'MED-BLD-02',
      name: 'District Medical Wing & RCC Annex',
      projectType: ProjectType.BUILDINGS,
      location: 'Madurai, Tamil Nadu',
      clientName: 'Public Works Department',
      workOrderNumber: 'WO/PWD/2026/214',
      contractValue: 18000000,
      plannedProfit: 2700000,
      plannedBudget: 15300000,
      startDate: new Date('2026-02-01'),
      endDate: new Date('2026-12-31'),
      status: ProjectStatus.ONGOING,
      createdById: '20000000-0000-0000-0000-000000000001',
      billingConfig: { create: {} },
    },
  });

  // 5b. Third Demo Project (Bridges - Empty BOQ example)
  const projectBridge = await prisma.project.upsert({
    where: { code: 'Thuraiyur_001' },
    update: {},
    create: {
      id: '30000000-0000-0000-0000-000000000003',
      code: 'Thuraiyur_001',
      name: 'Thuraiyur Bridge Construction',
      projectType: ProjectType.BRIDGES,
      location: 'Tiruchirappalli, Tamil Nadu',
      clientName: 'Public Works Department',
      workOrderNumber: 'WO/PWD/2026/319',
      contractValue: 12000000,
      plannedProfit: 2000000,
      plannedBudget: 10000000,
      startDate: new Date('2026-06-18'),
      endDate: new Date('2026-12-31'),
      status: ProjectStatus.ONGOING,
      createdById: '20000000-0000-0000-0000-000000000001',
      billingConfig: { create: {} },
    },
  });

  // 5c. Seed Main Contracts, Project-Specific Baseline BOQs, Schedules & Sample DSRs
  const projectSeedConfigs = [
    {
      project: project,
      contractNumber: 'CNT/NH45/2026/01',
      sourceFileName: 'Sample_BOQ_NH45_Roads.xlsx',
      sections: [
        {
          code: '1',
          title: '1. Site Clearance & Earthwork',
          items: [
            {
              itemNo: 1,
              itemCode: 'DSR-16.1',
              dsrCode: 'DSR-16.1',
              description: 'Clearing and grubbing road land including uprooting rank vegetation and trees',
              unit: 'sqm',
              plannedQuantity: 12000,
              unitRate: 45,
            },
            {
              itemNo: 2,
              itemCode: 'DSR-16.2',
              dsrCode: 'DSR-16.2',
              description: 'Earthwork in excavation in ordinary soil for roadway subgrade and shoulders',
              unit: 'cum',
              plannedQuantity: 8500,
              unitRate: 260,
            },
          ],
        },
        {
          code: '2',
          title: '2. Sub-Base & Base Courses',
          items: [
            {
              itemNo: 3,
              itemCode: 'MORTH-401',
              dsrCode: 'MORTH-401',
              description: 'Granular Sub-Base (GSB) Grading-I compacted to 98% MDD with vibratory roller',
              unit: 'cum',
              plannedQuantity: 3200,
              unitRate: 1850,
            },
            {
              itemNo: 4,
              itemCode: 'MORTH-406',
              dsrCode: 'MORTH-406',
              description: 'Wet Mix Macadam (WMM) base course laid by paver finisher and compacted',
              unit: 'cum',
              plannedQuantity: 2600,
              unitRate: 2350,
            },
          ],
        },
        {
          code: '3',
          title: '3. Bituminous Surfacing',
          items: [
            {
              itemNo: 5,
              itemCode: 'MORTH-502',
              dsrCode: 'MORTH-502',
              description: 'Providing and applying Primer Coat with Bitumen Emulsion SS1 over WMM',
              unit: 'sqm',
              plannedQuantity: 18000,
              unitRate: 52,
            },
            {
              itemNo: 6,
              itemCode: 'MORTH-505',
              dsrCode: 'MORTH-505',
              description: 'Dense Bituminous Macadam (DBM) 50mm thick using VG-30 bitumen',
              unit: 'cum',
              plannedQuantity: 540,
              unitRate: 9200,
            },
          ],
        },
        {
          code: '4',
          title: '4. Road Furniture & Safety',
          items: [
            {
              itemNo: 7,
              itemCode: 'MORTH-801',
              dsrCode: 'MORTH-801',
              description: 'Retro-reflective cautionary/mandatory road sign boards 900mm equilateral triangle',
              unit: 'nos',
              plannedQuantity: 45,
              unitRate: 4800,
            },
            {
              itemNo: 8,
              itemCode: 'ITEM-8',
              dsrCode: null,
              description: 'Other — Temporary barricading, cones and night traffic diversion arrangements',
              unit: 'ls',
              plannedQuantity: 1,
              unitRate: 170000,
            },
          ],
        },
      ],
      sampleDsr: {
        clientSyncId: 'seed-dsr-nh45-01',
        reportDate: '2026-12-15',
        weather: 'Clear',
        summaryEn: 'Subgrade excavation and embankment compaction completed between Ch. 4+200 and Ch. 4+650.',
        predefinedTags: ['excavation_progress', 'quality_ok'],
        workItemCode: 'DSR-16.2',
        quantityDone: 250,
      },
    },
    {
      project: projectBldg,
      contractNumber: 'CNT/MED/2026/02',
      sourceFileName: 'Sample_BOQ_Medical_Buildings.xlsx',
      sections: [
        {
          code: '1',
          title: '1. Substructure & Concrete Foundation',
          items: [
            {
              itemNo: 1,
              itemCode: 'CPWD-2.1',
              dsrCode: 'CPWD-2.1',
              description: 'Earthwork excavation in foundation trenches up to 1.5m depth in ordinary soil',
              unit: 'cum',
              plannedQuantity: 1800,
              unitRate: 245,
            },
            {
              itemNo: 2,
              itemCode: 'CPWD-4.1',
              dsrCode: 'CPWD-4.1',
              description: 'Providing and laying PCC 1:4:8 lean concrete bed under footings',
              unit: 'cum',
              plannedQuantity: 320,
              unitRate: 5150,
            },
          ],
        },
        {
          code: '2',
          title: '2. RCC Superstructure & Steel',
          items: [
            {
              itemNo: 3,
              itemCode: 'CPWD-5.2',
              dsrCode: 'CPWD-5.2',
              description: 'Reinforced Cement Concrete M25 grade in columns, beams and suspended slabs',
              unit: 'cum',
              plannedQuantity: 950,
              unitRate: 7850,
            },
            {
              itemNo: 4,
              itemCode: 'CPWD-5.22',
              dsrCode: 'CPWD-5.22',
              description: 'Thermo-Mechanically Treated Fe500D steel reinforcement bars bent and tied in place',
              unit: 'MT',
              plannedQuantity: 95,
              unitRate: 68500,
            },
          ],
        },
      ],
      sampleDsr: {
        clientSyncId: 'seed-dsr-med-01',
        reportDate: '2026-12-15',
        weather: 'Cloudy',
        summaryEn: 'Plinth beam steel reinforcement binding inspected and cleared for concreting in Block A.',
        predefinedTags: ['quality_ok'],
        workItemCode: 'CPWD-5.22',
        quantityDone: 4.5,
      },
    },
    {
      project: projectBridge,
      contractNumber: 'CNT/BRG/2026/03',
      sourceFileName: null,
      sections: [],
      sampleDsr: null,
    },
  ];

  for (const cfg of projectSeedConfigs) {
    const existingContract = await prisma.projectContract.findFirst({
      where: { projectId: cfg.project.id },
    });
    if (!existingContract) {
      await prisma.projectContract.create({
        data: {
          projectId: cfg.project.id,
          organizationId: mainOrg.id,
          contractType: ContractType.MAIN,
          contractNumber: cfg.contractNumber,
          contractValue: cfg.project.contractValue,
          startDate: cfg.project.startDate,
          endDate: cfg.project.endDate,
        },
      });
    }

    if (cfg.sections.length > 0) {
      const existingVersion = await prisma.boqVersion.findFirst({
        where: { projectId: cfg.project.id },
      });
      if (!existingVersion) {
        const version = await prisma.boqVersion.create({
          data: {
            projectId: cfg.project.id,
            versionNumber: 1,
            label: 'Baseline BOQ',
            isBaseline: true,
            isActive: true,
            sourceFileName: cfg.sourceFileName,
            createdById: '20000000-0000-0000-0000-000000000001',
          },
        });

        const itemByCode = new Map<string, string>();
        for (let sIdx = 0; sIdx < cfg.sections.length; sIdx++) {
          const sec = cfg.sections[sIdx];
          const section = await prisma.boqSection.create({
            data: {
              projectId: cfg.project.id,
              versionId: version.id,
              code: sec.code,
              title: sec.title,
              sortOrder: sIdx + 1,
            },
          });

          for (const it of sec.items) {
            const plannedAmount = Math.round(it.plannedQuantity * it.unitRate * 100) / 100;
            const createdItem = await prisma.boqItem.create({
              data: {
                projectId: cfg.project.id,
                versionId: version.id,
                sectionId: section.id,
                itemNo: it.itemNo,
                itemCode: it.itemCode,
                dsrCode: it.dsrCode,
                description: it.description,
                unit: it.unit,
                plannedQuantity: it.plannedQuantity,
                unitRate: it.unitRate,
                plannedAmount,
                plannedStartDate: cfg.project.startDate,
                plannedEndDate: cfg.project.endDate,
              },
            });
            itemByCode.set(it.itemCode, createdItem.id);

            await prisma.boqSchedule.upsert({
              where: {
                boqItemId_periodStart: {
                  boqItemId: createdItem.id,
                  periodStart: cfg.project.startDate,
                },
              },
              update: {},
              create: {
                projectId: cfg.project.id,
                boqItemId: createdItem.id,
                periodType: SchedulePeriodType.MILESTONE,
                periodStart: cfg.project.startDate,
                periodEnd: cfg.project.endDate,
                plannedQty: it.plannedQuantity,
                plannedAmount,
              },
            });
          }
        }

        if (cfg.sampleDsr) {
          const existingDsr = await prisma.dailySiteReport.findUnique({
            where: { clientSyncId: cfg.sampleDsr.clientSyncId },
          });
          const workBoqId = itemByCode.get(cfg.sampleDsr.workItemCode);
          if (!existingDsr && workBoqId) {
            await prisma.dailySiteReport.create({
              data: {
                projectId: cfg.project.id,
                reportDate: new Date(`${cfg.sampleDsr.reportDate}T00:00:00.000Z`),
                weather: cfg.sampleDsr.weather,
                summaryEn: cfg.sampleDsr.summaryEn,
                predefinedTags: cfg.sampleDsr.predefinedTags,
                status: ReportStatus.SUBMITTED,
                submittedById: '20000000-0000-0000-0000-000000000001',
                clientSyncId: cfg.sampleDsr.clientSyncId,
                workEntries: {
                  create: [
                    {
                      projectId: cfg.project.id,
                      boqItemId: workBoqId,
                      quantityDone: cfg.sampleDsr.quantityDone,
                    },
                  ],
                },
              },
            });
          }
        }
      }
    }
  }

  // 6. V3.1 Company-Wide Pool Seed (Materials, 10 Lorries, Workers)
  const poolMatId = '40000000-0000-0000-0000-000000000001';
  const existingPoolMat = await prisma.material.findFirst({ where: { id: poolMatId } });
  if (!existingPoolMat) {
    await prisma.material.create({
      data: {
        id: poolMatId,
        projectId: null,
        code: 'CEM-OPC53',
        name: 'OPC 53 Grade Cement',
        nameTa: 'OPC 53 கிரேடு சிமெண்ட்',
        category: 'Cement & Steel',
        unit: 'BAG',
        standardRate: 400,
        reorderLevel: 100,
      },
    });
    const seedLedger = [
      {
        id: '41000000-0000-0000-0000-000000000001',
        projectId: null,
        materialId: poolMatId,
        movementType: StockMovementType.OPENING,
        quantityDelta: 1000,
        unitRate: 400,
        totalCost: 400000,
        referenceType: 'COMPANY_OPENING',
        remarks: 'Central Warehouse Initial Stock',
        recordedById: '20000000-0000-0000-0000-000000000001',
      },
      {
        id: '41000000-0000-0000-0000-000000000002',
        projectId: project.id,
        toProjectId: project.id,
        materialId: poolMatId,
        movementType: StockMovementType.ALLOCATE,
        quantityDelta: 400,
        unitRate: 400,
        totalCost: 160000,
        referenceType: 'POOL_ALLOCATE',
        remarks: 'Dispatched to NH-45 Bypass',
        recordedById: '20000000-0000-0000-0000-000000000001',
      },
      {
        id: '41000000-0000-0000-0000-000000000003',
        projectId: projectBldg.id,
        toProjectId: projectBldg.id,
        materialId: poolMatId,
        movementType: StockMovementType.ALLOCATE,
        quantityDelta: 300,
        unitRate: 400,
        totalCost: 120000,
        referenceType: 'POOL_ALLOCATE',
        remarks: 'Dispatched to Medical Wing',
        recordedById: '20000000-0000-0000-0000-000000000001',
      },
      {
        id: '41000000-0000-0000-0000-000000000004',
        projectId: project.id,
        materialId: poolMatId,
        movementType: StockMovementType.SITE_RECEIPT,
        quantityDelta: 350,
        unitRate: 400,
        totalCost: 140000,
        referenceType: 'SITE_RECEIPT',
        remarks: 'Verified site receipt (50 bags short in transit)',
        recordedById: '20000000-0000-0000-0000-000000000003',
      },
      {
        id: '41000000-0000-0000-0000-000000000005',
        projectId: project.id,
        materialId: poolMatId,
        movementType: StockMovementType.SITE_ISSUE,
        quantityDelta: -200,
        unitRate: 400,
        totalCost: 80000,
        referenceType: 'SITE_ISSUE',
        remarks: 'Culvert slab pouring',
        recordedById: '20000000-0000-0000-0000-000000000003',
      },
      {
        id: '41000000-0000-0000-0000-000000000006',
        projectId: project.id,
        fromProjectId: project.id,
        toProjectId: null,
        materialId: poolMatId,
        movementType: StockMovementType.RETURN,
        quantityDelta: 50,
        unitRate: 400,
        totalCost: 20000,
        referenceType: 'RETURN',
        remarks: 'Surplus returned to Company Pool',
        recordedById: '20000000-0000-0000-0000-000000000003',
      },
      {
        id: '41000000-0000-0000-0000-000000000007',
        projectId: project.id,
        materialId: poolMatId,
        movementType: StockMovementType.WASTE,
        quantityDelta: -10,
        unitRate: 400,
        totalCost: 4000,
        referenceType: 'WASTE',
        remarks: 'Rain damaged bags',
        recordedById: '20000000-0000-0000-0000-000000000003',
      },
    ];
    for (const row of seedLedger) {
      await prisma.materialStockLedger.create({ data: row });
    }
  }

  await prisma.location.upsert({
    where: { code: 'WH-CENTRAL' },
    update: {},
    create: {
      id: '42000000-0000-0000-0000-000000000001',
      code: 'WH-CENTRAL',
      name: 'Central Company Warehouse (Trichy)',
      locationType: LocationType.CENTRAL_WAREHOUSE,
    },
  });

  await prisma.location.upsert({
    where: { code: 'SITE-NH45' },
    update: {},
    create: {
      id: '42000000-0000-0000-0000-000000000002',
      code: 'SITE-NH45',
      name: 'NH-45 Bypass Site Store',
      locationType: LocationType.PROJECT_SITE,
      projectId: project.id,
    },
  });

  for (let i = 1; i <= 10; i++) {
    const eqId = `50000000-0000-0000-0000-${String(i).padStart(12, '0')}`;
    const existingEq = await prisma.equipment.findFirst({ where: { id: eqId } });
    if (!existingEq) {
      await prisma.equipment.create({
        data: {
          id: eqId,
          projectId: null,
          assetCode: `LOR-${String(i).padStart(3, '0')}`,
          assetType: 'TIPPER_LORRY',
          name: `Tipper Lorry #${i}`,
          make: 'Tata Motors',
          model: 'Prima 2830.K',
          capacity: '16 Cum',
          registrationNumber: `TN-45-BX-${String(i).padStart(4, '0')}`,
          manufactureYear: 2024,
          ownerName: 'BillX Infra Pvt Ltd',
          ownership: OwnershipType.OWNED,
          hourlyRate: 1850,
          serviceIntervalHours: 250,
          nextServiceHours: 250,
          status: EquipmentStatus.ACTIVE,
        },
      });
      if (i <= 5) {
        await prisma.equipmentAssignment.create({
          data: {
            projectId: project.id,
            equipmentId: eqId,
            assignedFrom: new Date('2026-01-01'),
            assignedTo: new Date('2026-12-31'),
            operatorName: `Driver ${i}`,
            status: 'ACTIVE',
          },
        });
      } else if (i <= 9) {
        await prisma.equipmentAssignment.create({
          data: {
            projectId: projectBldg.id,
            equipmentId: eqId,
            assignedFrom: new Date('2026-02-01'),
            assignedTo: new Date('2026-12-31'),
            operatorName: `Driver ${i}`,
            status: 'ACTIVE',
          },
        });
      }
    }
  }

  await prisma.worker.upsert({
    where: { employeeCode: 'WRK-001' },
    update: {},
    create: {
      id: '60000000-0000-0000-0000-000000000001',
      organizationId: mainOrg.id,
      employeeCode: 'WRK-001',
      name: 'R. Muruganandam',
      nameTa: 'ஆர். முருகானந்தம்',
      skill: 'Master Mason',
      dailyWageRate: 1100,
      phone: '+91 98421 00101',
      status: 'AVAILABLE',
    },
  });

  console.log('Seed completed cleanly.');
}

seed()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
