import type { CostLineItem } from '../types/proposal-new';
import { ADD_ON_SUBCATEGORY } from './addOns';
import { isCategoryAdjustmentItem } from './categoryAdjustments';
import { isCustomOptionItem } from './costBreakdownSubcategories';

// These are measured quantities emitted by the built-in calculators. Older saved revisions
// have the same category and line descriptions but no explicit unit metadata.
export function getJobTreadUnit(item: CostLineItem): string {
  if (!Number.isFinite(item.quantity) || item.quantity <= 0) return '';
  if (typeof item.details?.unit === 'string') return item.details.unit.trim();
  if (isCategoryAdjustmentItem(item) || isCustomOptionItem(item)) return '';

  const description = item.description?.trim() || '';
  if (item.details?.addOnId) {
    return item.details.subcategory === ADD_ON_SUBCATEGORY.interiorFinish ? 'SF' : '';
  }

  switch (item.category) {
    case 'Decking Labor':
    case 'Decking Material':
      if (/^concrete steps(?: material)?$|\bdecking - cantilever$/i.test(description)) return 'LF';
      if (/^concrete band for fiberglass$|\bdecking (?:labor|material)$|\bdecking - (?:base|addl)$|^additional decking - .+ - (?:labor|material)$/i.test(description)) return 'SF';
      return '';
    case 'Tile Labor':
    case 'Tile Material':
      return 'LF';
    case 'Coping Labor':
    case 'Coping Material':
      return /\bcoping(?: material)?$/i.test(description) && !/^16x16 coping$/i.test(description) ? 'LF' : '';
    case 'Stone & Rockwork Labor':
    case 'Stone & Rockwork Material':
      if (/^bullnose(?: material)?$/i.test(description)) return 'LF';
      return /^(panel ledge|stacked stone|tile) rockwork$/i.test(description) ? 'SF' : '';
    case 'Masonry Labor':
    case 'Masonry Material':
      if (description === 'Columns') return 'LF';
      return /\bfacing$/i.test(description) ? 'SF' : '';
    case 'Interior Finish':
      if (description === 'Step & Bench Detail') return 'LF';
      if (description === 'Travel') return 'MI';
      return description !== 'Spa Finish' &&
        /^.+ finish$|^prep over 1,200 sqft$|^waterproofing \(microglass\)$/i.test(description) ? 'SF' : '';
    case 'Cleanup':
      if (description === 'Travel') return 'MI';
      return /^(over 500 sqft|rbb cleanup)$/i.test(description) ? 'SF' : '';
    case 'Excavation':
      if (/^dirt haul\b/i.test(description)) return 'CY';
      if (/^gravel install\b|^over 1,000 sqft$/i.test(description)) return 'SF';
      if (/^\d+" rbb$|^exposed pool wall forming$|^pool bonding$/i.test(description)) return 'LF';
      if (description === 'Site Prep') return 'HR';
      if (description === 'Additional Digging (Days)') return 'DAY';
      return description === 'Travel' ? 'MI' : '';
    case 'Plumbing':
      return /^(pool overrun|spa overrun|\d+(?:\.\d+)?" plumbing|water feature \d+|additional water feature run|infloor plumbing|conduit|water feature conduit run|strip forms \(rbb\)|exposed pool wall strip forms|cleaner line|auto-fill)$/i.test(description) ? 'LF' : '';
    case 'Electrical':
      if (description === 'Travel') return 'MI';
      return /^(homerun|auto-fill run|heat pump electrical overrun)$/i.test(description) ? 'LF' : '';
    case 'Gas':
      return description === 'Gas Overrun' ? 'LF' : '';
    case 'Steel':
      if (description === 'Travel') return 'MI';
      return /^(pool base|steps & bench|double curtain|\d+" rbb steel)$/i.test(description) ? 'LF' : '';
    case 'Shotcrete Labor':
    case 'Shotcrete Material':
      if (description === 'Travel') return 'MI';
      return /^(minimum labor|add'l labor|pool material|env \/ fuel)$/i.test(description) ? 'CY' : '';
    case 'Water Truck':
      return description === 'Water Truck' ? 'LOAD' : '';
    default:
      return '';
  }
}
