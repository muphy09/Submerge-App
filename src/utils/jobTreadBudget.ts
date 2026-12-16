import type { CostLineItem, Proposal } from '../types/proposal-new';
import { isCategoryAdjustmentItem, isRetailCategoryAdjustment } from './categoryAdjustments';
import { normalizeCostBreakdownForDisplay } from './costBreakdownDisplay';
import { isOffContractLineItem } from './offContractLineItems';
import { getJobTreadUnit } from './jobTreadUnits';
import {
  charlotteWestCostCodes, getJobTreadMapping, isJobTreadCostCredit, isJobTreadCostTax, isResolvedJobTreadMapping,
  type CostBucket, type JobTreadMapping,
} from './jobTreadMapping';

const headers = [
  'Cost Group', 'Cost Item Name', 'Description', 'Quantity', 'Unit',
  'Unit Cost', 'Unit Price', 'Taxable', 'Cost Code Number', 'Cost Type',
];

const groups: Record<CostBucket, string> = {
  plansAndEngineering: 'Plans & Engineering', layout: 'Layout', permit: 'Permit',
  excavation: 'Excavation', plumbing: 'Plumbing', gas: 'Gas', steel: 'Steel', electrical: 'Electrical',
  shotcreteLabor: 'Shotcrete', shotcreteMaterial: 'Shotcrete',
  tileLabor: 'Tile', tileMaterial: 'Tile',
  copingDeckingLabor: 'Coping/Decking', copingDeckingMaterial: 'Coping/Decking',
  stoneRockworkLabor: 'Stone/Rockwork', stoneRockworkMaterial: 'Stone/Rockwork',
  drainage: 'Drainage', waterFeatures: 'Water Features',
  equipmentOrdered: 'Equipment Ordered', equipmentSet: 'Equipment Set',
  cleanup: 'Cleanup', interiorFinish: 'Interior Finish', waterTruck: 'Water Truck',
  fiberglassShell: 'Fiberglass Shell', fiberglassInstall: 'Fiberglass Install',
  startupOrientation: 'Startup/Orientation', customFeatures: 'Custom Features',
};

export interface BudgetCost extends JobTreadMapping {
  sourceId: number;
  mappingKey: string;
  group: string;
  name: string;
  quantity: number;
  unit: string;
  unitCost: number;
  costCents: number;
  savedUnitPrice: string;
}

export interface BudgetReview extends JobTreadMapping {
  description: string;
  unit: string;
}

export const budgetCents = (value: number) =>
  Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100);

const decimal = (value: number) => value.toFixed(12).replace(/\.?0+$/, '');

function toBudgetAmounts(quantity: number, rate: number, costCents: number) {
  const exportQuantity = Number(decimal(quantity)) || 1;
  const savedRate = Number.isFinite(rate) ? Number(decimal(rate)) : NaN;
  const unitCost = budgetCents(exportQuantity * savedRate) === costCents
    ? savedRate
    : Number(decimal(costCents / 100 / exportQuantity));
  if (budgetCents(exportQuantity * unitCost) !== costCents) {
    throw new Error('A saved quantity and cost cannot be represented in the budget CSV.');
  }
  return { quantity: exportQuantity, unitCost, costCents };
}

function getDrainageSplit(item: CostLineItem) {
  const { drainageBaseCost: base, drainageOverageQuantity: quantity, drainageOverageUnitCost: rate } = item.details || {};
  if (typeof base === 'number' && typeof quantity === 'number' && typeof rate === 'number' &&
      Number.isFinite(base) && base >= 0 && Number.isFinite(quantity) && quantity > 0 &&
      Number.isFinite(rate) && rate > 0 && budgetCents(base + quantity * rate) === budgetCents(item.total)) {
    return { base, quantity, rate, unit: 'LF' };
  }

  // The legacy drainage calculator saved the base as unitPrice and the base plus overage as total.
  if (base === undefined && quantity === undefined && rate === undefined &&
      item.category === 'Drainage' && !item.details?.subcategory && item.quantity === 1 &&
      /^(downspout|deck|french|box) drain$/i.test(item.description) &&
      Number.isFinite(item.unitPrice) && item.unitPrice > 0 && item.unitPrice < item.total) {
    return { base: item.unitPrice, quantity: 1, rate: item.total - item.unitPrice, unit: '' };
  }
  return null;
}

function toBudgetRows(bucket: CostBucket, item: CostLineItem, costCents: number, sourceId: number, useWestCodes: boolean): BudgetCost[] {
  const classification = getJobTreadMapping(bucket, item, useWestCodes);
  const name = item.description?.trim() || item.category?.trim() || 'Cost item';
  const baseRow = { ...classification, sourceId, group: groups[bucket], name };
  if (bucket === 'drainage') {
    const split = getDrainageSplit(item);
    if (split) {
      const baseCents = budgetCents(split.base);
      return [
        { ...baseRow, name: `${name} - Base`, ...toBudgetAmounts(1, split.base, baseCents), unit: '', savedUnitPrice: '' },
        { ...baseRow, name: `${name} - Overage`, ...toBudgetAmounts(split.quantity, split.rate, costCents - baseCents), unit: split.unit, savedUnitPrice: '' },
      ];
    }
  }

  const lumpSum = bucket === 'drainage' || isJobTreadCostTax(item) || isJobTreadCostCredit(item);
  const quantity = !lumpSum && Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 1;
  const amounts = toBudgetAmounts(quantity, lumpSum ? item.total : item.unitPrice, costCents);
  const savedRetail = item.details?.retailOverride;
  const savedUnitPrice = typeof savedRetail === 'number' && Number.isFinite(savedRetail)
    ? decimal(budgetCents(savedRetail) / 100 / amounts.quantity)
    : '';
  const unit = lumpSum ? '' : getJobTreadUnit(item);
  return [{ ...baseRow, ...amounts, unit, savedUnitPrice }];
}

export function buildJobTreadBudget(proposal: Proposal) {
  const preOverhead = proposal.pricing?.totalCostsBeforeOverhead;
  const totalCogs = proposal.pricing?.totalCOGS;
  if (!proposal.costBreakdown || !Number.isFinite(preOverhead) || !Number.isFinite(totalCogs)) {
    throw new Error('This revision is missing its saved COGS totals.');
  }
  const breakdown = normalizeCostBreakdownForDisplay(proposal.costBreakdown);
  const useWestCodes = String(proposal.designerCode ?? '').trim() === '5555';
  const rows: BudgetCost[] = [];
  const names = new Set<string>(['cogs overhead']);
  let runningCost = 0;
  for (const bucket of Object.keys(groups) as CostBucket[]) {
    for (const item of breakdown[bucket] || []) {
      if (isOffContractLineItem(item) || isRetailCategoryAdjustment(item) ||
          (bucket === 'customFeatures' && !isCategoryAdjustmentItem(item) && item.total < 0)) continue;
      if (!Number.isFinite(item.total)) throw new Error('A saved COGS line has an invalid total.');
      // Round cumulative costs so fractional cents reconcile across the exported lines.
      const previousCents = budgetCents(runningCost);
      runningCost += item.total;
      for (const row of toBudgetRows(bucket, item, budgetCents(runningCost) - previousCents, rows.length, useWestCodes)) {
        const name = row.name;
        for (let suffix = 2; names.has(row.name.toLowerCase()); suffix++) row.name = `${name} (${suffix})`;
        names.add(row.name.toLowerCase());
        rows.push(row);
      }
    }
  }
  if (!rows.length || budgetCents(runningCost) !== budgetCents(preOverhead)) {
    throw new Error('The saved in-contract cost lines do not reconcile to the saved COGS subtotal. Review this revision before exporting.');
  }
  const totalCostCents = budgetCents(totalCogs);
  const overheadCents = totalCostCents - budgetCents(preOverhead);
  if (overheadCents) {
    rows.push({ group: 'COGS Overhead', name: 'COGS Overhead', sourceId: rows.length, quantity: 1, unit: '',
      unitCost: overheadCents / 100, costCents: overheadCents, costType: 'Other',
      costCode: useWestCodes ? '2300' : '', mappingKey: 'cogs-overhead', savedUnitPrice: '' });
  }
  return { rows, totalCostCents,
    mappingScope: proposal.franchiseId || proposal.designerCode || 'default',
    costCodes: useWestCodes ? Object.entries(charlotteWestCostCodes) : [] };
}

function csvText(value: string): string {
  // Text fields can originate in catalog or user input and may be opened in a spreadsheet.
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function serializeJobTreadBudget(rows: BudgetCost[], reviews: BudgetReview[]): string {
  const lines = rows.map((row, index) => {
    const review = reviews[index];
    if (!review || !isResolvedJobTreadMapping(review)) {
      throw new Error('Resolve every cost code and cost type before downloading the CSV.');
    }
    return [
      csvText(row.group), csvText(row.name), csvText(review.description.trim()), decimal(row.quantity),
      csvText(review.unit.trim()), decimal(row.unitCost), row.savedUnitPrice, '',
      csvText(review.costCode.trim()), review.costType,
    ].join(',');
  });
  return [headers.join(','), ...lines, ''].join('\r\n');
}
