import { ProjectType } from '@prisma/client';

export interface CatalogSeedItem {
  projectType: ProjectType;
  sectionName: string;
  dsrCode: string;
  description: string;
  descriptionTa: string;
  unit: string;
  defaultRate: number;
}

export const IS1200_UNITS = [
  'cum',
  'sqm',
  'rmt',
  'kg',
  'mt',
  'nos',
  'ls',
  'litre',
  'bag',
  'shift',
  'Other',
] as const;

export type Is1200Unit = (typeof IS1200_UNITS)[number];

const UNIT_ALIASES: Record<string, string> = {
  cum: 'cum',
  'cu.m': 'cum',
  'cu m': 'cum',
  'cu mtr': 'cum',
  'cu. mtr': 'cum',
  'cu.mtr': 'cum',
  'c.u.m': 'cum',
  'm3': 'cum',
  'm³': 'cum',
  'm^3': 'cum',
  'cubic meter': 'cum',
  'cubic metre': 'cum',
  sqm: 'sqm',
  'sq.m': 'sqm',
  'sq m': 'sqm',
  'sq mtr': 'sqm',
  'sq. mtr': 'sqm',
  'sq.mtr': 'sqm',
  's.q.m': 'sqm',
  'm2': 'sqm',
  'm²': 'sqm',
  'm^2': 'sqm',
  'square meter': 'sqm',
  'square metre': 'sqm',
  rmt: 'rmt',
  'r.m.t': 'rmt',
  'r.m': 'rmt',
  'r.mtr': 'rmt',
  'r. mtr': 'rmt',
  'r mtr': 'rmt',
  rm: 'rmt',
  m: 'rmt',
  meter: 'rmt',
  metre: 'rmt',
  'running meter': 'rmt',
  'running metre': 'rmt',
  kg: 'kg',
  kgs: 'kg',
  kilogram: 'kg',
  mt: 'mt',
  'm.t': 'mt',
  ton: 'mt',
  tonne: 'mt',
  tonnes: 'mt',
  nos: 'nos',
  no: 'nos',
  pc: 'nos',
  pcs: 'nos',
  ea: 'nos',
  each: 'nos',
  unit: 'nos',
  ls: 'ls',
  'l.s': 'ls',
  'lump sum': 'ls',
  lumpsum: 'ls',
  litre: 'litre',
  litres: 'litre',
  liter: 'litre',
  liters: 'litre',
  ltr: 'litre',
  ltrs: 'litre',
  bag: 'bag',
  bags: 'bag',
  shift: 'shift',
  other: 'Other',
};

export function normalizeIs1200Unit(raw: string): { unit: string; exact: boolean; ambiguous: boolean } {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\.+$/g, '').trim();
  if (!cleaned) return { unit: '', exact: false, ambiguous: true };
  if (UNIT_ALIASES[cleaned]) {
    const mapped = UNIT_ALIASES[cleaned];
    return { unit: mapped, exact: mapped === raw.trim(), ambiguous: false };
  }
  return { unit: raw.trim(), exact: false, ambiguous: true };
}

export const STANDARD_WORK_CATALOG: CatalogSeedItem[] = [
  // ── ROADS ────────────────────────────────────────────────────────────────
  {
    projectType: ProjectType.ROADS,
    sectionName: '1. Site Clearance & Earthwork',
    dsrCode: 'DSR-16.1',
    description: 'Clearing and grubbing road land including uprooting rank vegetation and trees',
    descriptionTa: 'சாலை நிலத்தை சுத்தம் செய்து மரவேர்களை அகற்றுதல்',
    unit: 'sqm',
    defaultRate: 45,
  },
  {
    projectType: ProjectType.ROADS,
    sectionName: '1. Site Clearance & Earthwork',
    dsrCode: 'DSR-16.2',
    description: 'Earthwork in excavation in ordinary soil for roadway subgrade and shoulders',
    descriptionTa: 'சாலை அடித்தளத்திற்கு சாதாரண மண்ணில் அகழ்வு பணி',
    unit: 'cum',
    defaultRate: 260,
  },
  {
    projectType: ProjectType.ROADS,
    sectionName: '2. Sub-Base & Base Courses',
    dsrCode: 'MORTH-401',
    description: 'Granular Sub-Base (GSB) Grading-I compacted to 98% MDD with vibratory roller',
    descriptionTa: 'கிரானுலர் சப்-பேஸ் (GSB) அடுக்கு அமைத்தல்',
    unit: 'cum',
    defaultRate: 1850,
  },
  {
    projectType: ProjectType.ROADS,
    sectionName: '2. Sub-Base & Base Courses',
    dsrCode: 'MORTH-406',
    description: 'Wet Mix Macadam (WMM) base course laid by paver finisher and compacted',
    descriptionTa: 'வெட் மிக்ஸ் மெக்கடம் (WMM) அடிப்படை அடுக்கு',
    unit: 'cum',
    defaultRate: 2350,
  },
  {
    projectType: ProjectType.ROADS,
    sectionName: '3. Bituminous Surfacing',
    dsrCode: 'MORTH-502',
    description: 'Providing and applying Primer Coat with Bitumen Emulsion SS1 over WMM',
    descriptionTa: 'பிடுமென் பிரைமர் கோட் பூசுதல்',
    unit: 'sqm',
    defaultRate: 52,
  },
  {
    projectType: ProjectType.ROADS,
    sectionName: '3. Bituminous Surfacing',
    dsrCode: 'MORTH-505',
    description: 'Dense Bituminous Macadam (DBM) 50mm thick using VG-30 bitumen',
    descriptionTa: 'அடர்த்தியான பிடுமென் மெக்கடம் (DBM) அடுக்கு',
    unit: 'cum',
    defaultRate: 9200,
  },
  {
    projectType: ProjectType.ROADS,
    sectionName: '4. Road Furniture & Safety',
    dsrCode: 'MORTH-801',
    description: 'Retro-reflective cautionary/mandatory road sign boards 900mm equilateral triangle',
    descriptionTa: 'சாலை பாதுகாப்பு பிரதிபலிப்பு அறிவிப்பு பலகைகள்',
    unit: 'nos',
    defaultRate: 4800,
  },

  // ── BUILDINGS ────────────────────────────────────────────────────────────
  {
    projectType: ProjectType.BUILDINGS,
    sectionName: '1. Substructure & Foundation',
    dsrCode: 'DSR-2.8',
    description: 'Earthwork in excavation in foundation trenches up to 1.5m depth',
    descriptionTa: 'அடித்தள குழிகள் தோண்டுதல் (1.5 மீ ஆழம் வரை)',
    unit: 'cum',
    defaultRate: 295,
  },
  {
    projectType: ProjectType.BUILDINGS,
    sectionName: '1. Substructure & Foundation',
    dsrCode: 'DSR-4.1',
    description: 'Providing and laying Plain Cement Concrete (PCC) 1:4:8 in foundation levelling course',
    descriptionTa: 'அடித்தள சமன்படுத்தும் PCC 1:4:8 கான்கிரீட் பணி',
    unit: 'cum',
    defaultRate: 5200,
  },
  {
    projectType: ProjectType.BUILDINGS,
    sectionName: '2. RCC Superstructure',
    dsrCode: 'DSR-5.1',
    description: 'Reinforced Cement Concrete (RCC) M25 grade in columns, beams and slabs',
    descriptionTa: 'தூண்கள் மற்றும் தளங்களில் RCC M25 கான்கிரீட் பணி',
    unit: 'cum',
    defaultRate: 8400,
  },
  {
    projectType: ProjectType.BUILDINGS,
    sectionName: '2. RCC Superstructure',
    dsrCode: 'DSR-5.22',
    description: 'Thermo-Mechanically Treated (TMT) Fe-500D steel reinforcement cutting, bending & placing',
    descriptionTa: 'TMT Fe-500D கம்பி வெட்டி வளைத்து கட்டுதல்',
    unit: 'kg',
    defaultRate: 84,
  },
  {
    projectType: ProjectType.BUILDINGS,
    sectionName: '3. Masonry & Plastering',
    dsrCode: 'DSR-6.1',
    description: 'Brickwork with common burnt clay F.P.S. bricks in CM 1:6 in superstructure',
    descriptionTa: 'மேல்கட்டுமானத்தில் 1:6 சிமெண்ட் கலவையில் செங்கல் சுவர்',
    unit: 'cum',
    defaultRate: 6450,
  },
  {
    projectType: ProjectType.BUILDINGS,
    sectionName: '3. Masonry & Plastering',
    dsrCode: 'DSR-13.1',
    description: '12mm cement plastering in CM 1:4 on internal walls finished smooth',
    descriptionTa: 'உட்புற சுவர்களில் 12மிமீ சிமெண்ட் பூச்சு',
    unit: 'sqm',
    defaultRate: 290,
  },

  // ── BRIDGES ──────────────────────────────────────────────────────────────
  {
    projectType: ProjectType.BRIDGES,
    sectionName: '1. Piling & Substructure',
    dsrCode: 'BR-20.1',
    description: 'Bored cast-in-situ RCC pile 1000mm dia M35 grade concrete including boring',
    descriptionTa: '1000மிமீ விட்டம் கொண்ட RCC பைல் அடித்தளம்',
    unit: 'rmt',
    defaultRate: 14500,
  },
  {
    projectType: ProjectType.BRIDGES,
    sectionName: '1. Piling & Substructure',
    dsrCode: 'BR-21.3',
    description: 'RCC M35 grade concrete in pile caps, piers and abutments',
    descriptionTa: 'தூண் அடித்தளம் மற்றும் பியர்களில் RCC M35 கான்கிரீட்',
    unit: 'cum',
    defaultRate: 9600,
  },
  {
    projectType: ProjectType.BRIDGES,
    sectionName: '2. Superstructure & Bearings',
    dsrCode: 'BR-22.2',
    description: 'Pre-stressed / RCC M40 concrete in bridge deck slab and girders',
    descriptionTa: 'பாலம் டெக் ஸ்லாப் மற்றும் கர்டர்களில் RCC M40 கான்கிரீட்',
    unit: 'cum',
    defaultRate: 11800,
  },
  {
    projectType: ProjectType.BRIDGES,
    sectionName: '2. Superstructure & Bearings',
    dsrCode: 'BR-24.1',
    description: 'Supply and fixing elastomeric bearings confirming to IRC:83 Part II',
    descriptionTa: 'பாலம் எலாஸ்டோமெரிக் பேரிங் பொருத்துதல்',
    unit: 'nos',
    defaultRate: 18500,
  },

  // ── CULVERTS & DRAINAGE ──────────────────────────────────────────────────
  {
    projectType: ProjectType.CULVERTS_DRAINAGE,
    sectionName: '1. Excavation & Bedding',
    dsrCode: 'DR-1.1',
    description: 'Excavation for storm water drain / box culvert foundation in all soil strata',
    descriptionTa: 'மழைநீர் வடிகால் / கல்வர்ட் அடித்தள அகழ்வு பணி',
    unit: 'cum',
    defaultRate: 310,
  },
  {
    projectType: ProjectType.CULVERTS_DRAINAGE,
    sectionName: '2. Box Culvert & Drain Body',
    dsrCode: 'DR-2.4',
    description: 'RCC M25 concrete for storm water drain walls, base slab and cover slab',
    descriptionTa: 'வடிகால் சுவர் மற்றும் மூடி ஸ்லாப் RCC M25 பணி',
    unit: 'cum',
    defaultRate: 8600,
  },
  {
    projectType: ProjectType.CULVERTS_DRAINAGE,
    sectionName: '3. Pipe Culverts',
    dsrCode: 'DR-3.2',
    description: 'Providing and laying NP4 RCC Hume Pipes 1000mm dia with collar joints',
    descriptionTa: '1000மிமீ NP4 RCC ஹ்யூம் குழாய் பதித்தல்',
    unit: 'rmt',
    defaultRate: 6200,
  },

  // ── IRRIGATION & CANAL ───────────────────────────────────────────────────
  {
    projectType: ProjectType.IRRIGATION_CANAL,
    sectionName: '1. Canal Earthwork',
    dsrCode: 'IR-1.2',
    description: 'Earthwork excavation for main/branch canal trapezoidal section',
    descriptionTa: 'பாசன கால்வாய் அகழ்வு பணி',
    unit: 'cum',
    defaultRate: 245,
  },
  {
    projectType: ProjectType.IRRIGATION_CANAL,
    sectionName: '2. Canal Lining & Structures',
    dsrCode: 'IR-2.5',
    description: 'Cement Concrete M15 canal lining 75mm thick with expansion joints',
    descriptionTa: '75மிமீ தடிமன் கால்வாய் சிமெண்ட் கான்கிரீட் லைனிங்',
    unit: 'sqm',
    defaultRate: 780,
  },
  {
    projectType: ProjectType.IRRIGATION_CANAL,
    sectionName: '3. Sluice & Regulators',
    dsrCode: 'IR-3.1',
    description: 'Supply and erection of MS vertical sluice gate with hoisting arrangement',
    descriptionTa: 'கால்வாய் மதகு இரும்பு கதவு பொருத்துதல்',
    unit: 'nos',
    defaultRate: 68000,
  },

  // ── WATER SUPPLY ─────────────────────────────────────────────────────────
  {
    projectType: ProjectType.WATER_SUPPLY,
    sectionName: '1. Trenching & Pipe Laying',
    dsrCode: 'WS-1.1',
    description: 'Excavation of pipe trenches in ordinary soil up to 1.5m depth and refilling',
    descriptionTa: 'குடிநீர் குழாய் பதிப்பதற்கான அகழி தோண்டுதல்',
    unit: 'cum',
    defaultRate: 280,
  },
  {
    projectType: ProjectType.WATER_SUPPLY,
    sectionName: '1. Trenching & Pipe Laying',
    dsrCode: 'WS-2.3',
    description: 'Supplying, laying and jointing DI K-9 pipes 200mm dia with EPDM gaskets',
    descriptionTa: '200மிமீ DI K-9 குடிநீர் குழாய் பதித்து இணைத்தல்',
    unit: 'rmt',
    defaultRate: 2650,
  },
  {
    projectType: ProjectType.WATER_SUPPLY,
    sectionName: '2. Valves & OHT Storage',
    dsrCode: 'WS-3.4',
    description: 'Providing and fixing CI sluice valve 200mm dia PN 1.0 flanged',
    descriptionTa: '200மிமீ குடிநீர் கட்டுப்பாட்டு வால்வு பொருத்துதல்',
    unit: 'nos',
    defaultRate: 14200,
  },
];

export interface DefaultBoqSection {
  code: string;
  title: string;
  titleTa: string;
  suggestedCategories: string[];
}

/**
 * Project-type-specific default BOQ sections used by the Manual BOQ Editor (Test D & Test E).
 * Roads vs Buildings vs Bridges etc. start with clean domain-accurate structures without requiring Excel upload.
 */
export const DEFAULT_BOQ_SECTIONS: Record<ProjectType, DefaultBoqSection[]> = {
  [ProjectType.ROADS]: [
    {
      code: 'RD-01',
      title: '1. Site Clearing & Earthwork',
      titleTa: '1. தள சுத்திகரிப்பு மற்றும் மண் வேலை',
      suggestedCategories: ['Excavation', 'Embankment', 'Subgrade'],
    },
    {
      code: 'RD-02',
      title: '2. Granular Sub-base (GSB & WMM)',
      titleTa: '2. கிரானுலர் சப்-பேஸ் (GSB & WMM)',
      suggestedCategories: ['GSB', 'WMM', 'Prime Coat'],
    },
    {
      code: 'RD-03',
      title: '3. Bituminous Courses (DBM & BC)',
      titleTa: '3. தார் சாலை அடுக்குகள் (DBM & BC)',
      suggestedCategories: ['Tack Coat', 'DBM', 'Bituminous Concrete'],
    },
    {
      code: 'RD-04',
      title: '4. Drainage, Shoulders & Road Furniture',
      titleTa: '4. வடிகால் மற்றும் சாலை பாதுகாப்பு பொருட்கள்',
      suggestedCategories: ['Kerb', 'Drain', 'Signage', 'Markings'],
    },
  ],
  [ProjectType.BUILDINGS]: [
    {
      code: 'BL-01',
      title: '1. Excavation & Foundation Works',
      titleTa: '1. அடித்தள மண் அகழ்வு மற்றும் கான்கிரீட்',
      suggestedCategories: ['Excavation', 'PCC', 'Footing'],
    },
    {
      code: 'BL-02',
      title: '2. RCC Frame & Superstructure',
      titleTa: '2. ஆர்.சி.சி கட்டிட சட்டகம் மற்றும் சுவர்',
      suggestedCategories: ['Columns', 'Beams', 'Slabs', 'TMT Steel', 'Brickwork'],
    },
    {
      code: 'BL-03',
      title: '3. Plastering, Flooring & Finishes',
      titleTa: '3. பூச்சு, தரை மற்றும் வண்ணப்பூச்சு',
      suggestedCategories: ['Plastering', 'Tiles', 'Waterproofing', 'Painting'],
    },
    {
      code: 'BL-04',
      title: '4. Doors, Windows & MEP Services',
      titleTa: '4. கதவு, ஜன்னல், மின் மற்றும் குழாய் பணிகள்',
      suggestedCategories: ['Joinery', 'Plumbing', 'Electrical'],
    },
  ],
  [ProjectType.BRIDGES]: [
    {
      code: 'BR-01',
      title: '1. Piling & Well Foundations',
      titleTa: '1. பைல் மற்றும் கிணறு அடித்தளம்',
      suggestedCategories: ['Boring', 'Pile Cap', 'Coarse Concrete'],
    },
    {
      code: 'BR-02',
      title: '2. Abutments, Piers & Bearings',
      titleTa: '2. பாலத் தூண்கள் மற்றும் தாங்கிகள்',
      suggestedCategories: ['Pier Shaft', 'Pier Cap', 'Elastomeric Bearings'],
    },
    {
      code: 'BR-03',
      title: '3. Deck Slab & PSC Girders',
      titleTa: '3. டெக் ஸ்லாப் மற்றும் கர்டர்கள்',
      suggestedCategories: ['Prestressing', 'Deck RCC', 'Crash Barrier'],
    },
    {
      code: 'BR-04',
      title: '4. Approaches & Expansion Joints',
      titleTa: '4. அணுகு சாலை மற்றும் விரிவாக்க இணைப்புகள்',
      suggestedCategories: ['RE Wall', 'Expansion Joint', 'Wearing Coat'],
    },
  ],
  [ProjectType.CULVERTS_DRAINAGE]: [
    {
      code: 'CD-01',
      title: '1. Trench Excavation & Bedding',
      titleTa: '1. அகழி தோண்டுதல் மற்றும் படுக்கை',
      suggestedCategories: ['Excavation', 'PCC Bedding'],
    },
    {
      code: 'CD-02',
      title: '2. Box Culvert / NP3 Hume Pipes',
      titleTa: '2. பாக்ஸ் கல்வர்ட் மற்றும் ஹியூம் குழாய்',
      suggestedCategories: ['RCC Box', 'NP3 Pipe', 'Headwalls'],
    },
    {
      code: 'CD-03',
      title: '3. Stone Pitching & Apron',
      titleTa: '3. கல் பாவல் மற்றும் பாதுகாப்பு தளம்',
      suggestedCategories: ['Riprap', 'Filter Media'],
    },
  ],
  [ProjectType.IRRIGATION_CANAL]: [
    {
      code: 'IR-01',
      title: '1. Canal Earthwork & Embankment',
      titleTa: '1. கால்வாய் மண் அகழ்வு மற்றும் கரை',
      suggestedCategories: ['Trapezoidal Cutting', 'Compacted Bank'],
    },
    {
      code: 'IR-02',
      title: '2. Canal Concrete Lining',
      titleTa: '2. கால்வாய் கான்கிரீட் லைனிங்',
      suggestedCategories: ['M15 Lining', 'Joint Sealant'],
    },
    {
      code: 'IR-03',
      title: '3. Sluices, Drops & Regulators',
      titleTa: '3. மதகு மற்றும் கட்டுப்பாட்டு அமைப்புகள்',
      suggestedCategories: ['MS Gate', 'Hoisting Gear'],
    },
  ],
  [ProjectType.WATER_SUPPLY]: [
    {
      code: 'WS-01',
      title: '1. Pipeline Trenching & Bedding',
      titleTa: '1. குழாய் அகழி மற்றும் மணல் படுக்கை',
      suggestedCategories: ['Trenching', 'Sand Bedding', 'Refilling'],
    },
    {
      code: 'WS-02',
      title: '2. Rising Main & Distribution Pipes',
      titleTa: '2. குடிநீர் குழாய் பதிப்பு (DI/HDPE)',
      suggestedCategories: ['DI K-9 Pipe', 'HDPE', 'Hydrotesting'],
    },
    {
      code: 'WS-03',
      title: '3. Valves, Chambers & OHT Works',
      titleTa: '3. வால்வு அறை மற்றும் மேல்நிலைத் தொட்டி',
      suggestedCategories: ['Sluice Valve', 'OHT Staging', 'HSC'],
    },
  ],
  [ProjectType.OTHER]: [
    {
      code: 'OT-01',
      title: '1. Preparatory & Enabling Works',
      titleTa: '1. ஆரம்ப கட்ட பணிகள்',
      suggestedCategories: ['Site Survey', 'Mobilization'],
    },
    {
      code: 'OT-02',
      title: '2. Core Civil & Structural Scope',
      titleTa: '2. முக்கிய சிவில் கட்டுமான பணிகள்',
      suggestedCategories: ['Civil Works', 'Equipment Erection'],
    },
    {
      code: 'OT-03',
      title: '3. Finishing, Testing & Commissioning',
      titleTa: '3. இறுதி சோதனை மற்றும் ஒப்படைப்பு',
      suggestedCategories: ['QA Testing', 'Demobilization'],
    },
  ],
};

export function getDefaultBoqSections(projectType: ProjectType): DefaultBoqSection[] {
  return DEFAULT_BOQ_SECTIONS[projectType] ?? DEFAULT_BOQ_SECTIONS[ProjectType.OTHER];
}
