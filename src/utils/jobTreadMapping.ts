import type { CostBreakdown, CostLineItem } from '../types/proposal-new';
import { isCategoryAdjustmentItem } from './categoryAdjustments';
import { isCustomOptionItem } from './costBreakdownSubcategories';

export type CostBucket = Exclude<keyof CostBreakdown, 'totals'>;
export const jobTreadCostTypes = ['Labor', 'Materials', 'Other', 'Subcontractor'] as const;
type CostType = typeof jobTreadCostTypes[number];

export interface JobTreadMapping {
  costCode: string;
  costType: CostType | '';
}

export const charlotteWestCostCodes = {
  '1000': 'General Conditions',
  '1100': 'Permits & Inspections',
  '1200': 'Excavation & Soil Prep',
  '1300': 'Pool Shell & Structure',
  '1400': 'Plumbing & Equipment',
  '1500': 'Electrical & Lighting',
  '1600': 'Tile & Coping',
  '1700': 'Decking & Hardscape',
  '1800': 'Safety Fencing / Permits',
  '1900': 'Site Cleanup & Punch',
  '2000': 'Warranty & Follow-Up Service',
  '2100': 'Interior Finish',
  '2200': 'Startup & Orientation',
  '2300': 'COGS Overhead',
};

const costCodesByBucket: Partial<Record<CostBucket, keyof typeof charlotteWestCostCodes>> = {
  plansAndEngineering: '1000', layout: '1000', permit: '1100', excavation: '1200',
  steel: '1300', shotcreteLabor: '1300', shotcreteMaterial: '1300',
  fiberglassShell: '1300', fiberglassInstall: '1300',
  plumbing: '1400', gas: '1400', equipmentOrdered: '1400', equipmentSet: '1400',
  electrical: '1500', tileLabor: '1600', tileMaterial: '1600', cleanup: '1900',
  interiorFinish: '2100', waterTruck: '1000', startupOrientation: '2200',
};

export function isJobTreadCostCredit(item: CostLineItem): boolean {
  return !isCategoryAdjustmentItem(item) && !isCustomOptionItem(item) && /\bpap discount\b/i.test(item.description);
}

export function isJobTreadCostTax(item: CostLineItem): boolean {
  return !isCategoryAdjustmentItem(item) && !item.details?.addOnId && !isCustomOptionItem(item) &&
    (/^tax$/i.test(item.category) || /^tax$|\b(?:sales|materials?|equipment|state|county) tax\b/i.test(item.description));
}

function westCostCode(bucket: CostBucket, label: string, item: CostLineItem): string {
  if (bucket === 'plansAndEngineering' && label.startsWith('soil sample')) return '1200';
  if (bucket === 'layout' && /\bsafety fenc/i.test(label)) return '1800';
  if (bucket === 'permit' && /\bsafety fenc/i.test(label)) return '1800';
  if (bucket === 'startupOrientation') {
    if (/\bwarranty\b|follow.up/i.test(label)) return '2000';
    if (/\bautomation\b|equipment commissioning/i.test(label)) return '1400';
  }
  if (bucket === 'equipmentOrdered' && /^(pool|spa) light\b/i.test(label)) return '1500';
  if (bucket === 'plumbing' && /conduit|strip forms/i.test(label)) return '';
  if ((bucket === 'steel' || bucket === 'excavation') && /\bbonding\b/i.test(label)) return '';
  if (bucket === 'cleanup' && /rough grading/i.test(label)) return '1200';
  if (bucket === 'drainage') {
    if (label === 'deck drain') return '1700';
    if (label === 'french drain') return '1200';
  }
  if (bucket === 'copingDeckingLabor' || bucket === 'copingDeckingMaterial') {
    if (/^coping\b/i.test(item.category)) return '1600';
    if (/^decking\b/i.test(item.category)) return '1700';
  }
  if (bucket === 'stoneRockworkLabor' || bucket === 'stoneRockworkMaterial') {
    if (/pool wall facing|rbb facing|coping/i.test(label)) return '1600';
    if (/\bspillway\b/i.test(label)) return '1300';
  }
  if (bucket === 'waterFeatures' && item.details?.sourceCategory === 'Water Features') return '1400';
  return costCodesByBucket[bucket] || '';
}

function sourceCostType(bucket: CostBucket, label: string, item: CostLineItem): JobTreadMapping['costType'] {
  if (isJobTreadCostTax(item) || isJobTreadCostCredit(item)) return 'Other';
  if (/^travel$|^dirt haul\b|permit fee|surcharge|^freight$|^env\s*\/\s*fuel$/i.test(label)) return 'Other';
  if (/\bmaterials?$/i.test(item.category)) return 'Materials';
  if (/\blabor$/i.test(item.category)) return 'Labor';
  switch (bucket) {
    case 'plansAndEngineering':
    case 'waterTruck': return 'Other';
    case 'permit': return label === 'permit runner' ? '' : 'Other';
    case 'layout': return /^(pool only|spa)$/i.test(label) ? 'Labor' : '';
    case 'excavation': return /^gravel\b/i.test(label) && !/install/i.test(label) ? 'Materials' : '';
    case 'plumbing': return /^(manifold|additional skimmers|valve actuator)$/i.test(label) ? 'Materials' : '';
    case 'equipmentOrdered':
    case 'waterFeatures': return item.details?.addOnId ? '' : 'Materials';
    case 'equipmentSet': return 'Labor';
    case 'cleanup': return 'Labor';
    case 'startupOrientation': return /^start.up\b|^add automation$/i.test(label) ? 'Labor' : '';
    case 'fiberglassShell': return 'Materials';
    case 'fiberglassInstall':
      if (label === 'gravel') return 'Materials';
      return /^install\b/i.test(label) ? 'Labor' : '';
    default: return '';
  }
}

export function getJobTreadMapping(bucket: CostBucket, item: CostLineItem, useWestCodes: boolean) {
  const label = String(item.description || '').trim().toLowerCase();
  const custom = bucket === 'customFeatures' || isCustomOptionItem(item);
  const adjustment = isCategoryAdjustmentItem(item);
  const costCode = useWestCodes && !custom ? westCostCode(bucket, label, item) : '';
  const costType = adjustment ? 'Other' : custom ? '' : sourceCostType(bucket, label, item);
  // Use the saved item name for ambiguous scope so a choice for one item cannot classify unrelated work.
  const mappingKey = costCode && costType ? JSON.stringify([bucket, costCode, costType]) :
    JSON.stringify([bucket, item.category, label, costCode, costType]);
  return { costCode, costType, mappingKey };
}

export function isResolvedJobTreadMapping(mapping: JobTreadMapping): boolean {
  return /^\d{1,16}$/.test(mapping.costCode.trim()) && !/^0+$/.test(mapping.costCode.trim()) &&
    jobTreadCostTypes.some(type => type === mapping.costType);
}

export function readJobTreadMappings(scope: string): Map<string, JobTreadMapping> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(`submerge.jobtread-mapping.v1.${scope}`) || '[]');
    if (!Array.isArray(stored)) return new Map();
    return new Map(stored.filter(entry => Array.isArray(entry) && typeof entry[0] === 'string' &&
      typeof entry[1]?.costCode === 'string' && isResolvedJobTreadMapping(entry[1])));
  } catch {
    return new Map();
  }
}

export function saveJobTreadMapping(scope: string, key: string, mapping: JobTreadMapping) {
  const mappings = readJobTreadMappings(scope);
  mappings.set(key, { costCode: mapping.costCode.trim(), costType: mapping.costType });
  localStorage.setItem(`submerge.jobtread-mapping.v1.${scope}`, JSON.stringify([...mappings]));
}
