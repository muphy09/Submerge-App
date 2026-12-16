import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const directory = resolve('recovery-output/2026-11-18-alexis-copy');
const data = JSON.parse(await readFile(resolve(directory, 'source-and-model.json'), 'utf8'));
const compiled = await build({
  stdin: { contents: `export { default as Engine } from './src/services/masterPricingEngine';
    export { buildCopyPricing, withTemporaryPricingSnapshot } from './src/services/pricingDataStore';
    export { hydrateProposalEquipmentFromRevision } from './src/services/pricingRevisionReview';
    export { listAllVersions } from './src/utils/proposalVersions';
    export { ensureProposalWorkflow } from './src/services/proposalWorkflow';
    export { normalizePapDiscounts } from './src/utils/papDiscounts';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent',
  plugins: [{ name: 'expose-existing-pricing-normalization', setup(builder) {
    builder.onLoad({ filter: /[\\/]pricingDataStore\.ts$/ }, async ({ path }) => ({
      contents: await readFile(path, 'utf8') + `\nexport function buildCopyPricing(raw: any, tier: string) { return resolvePricingForTier(normalizePricingState(mergeDeep(defaultSnapshot, raw), raw), tier, {bronzeIncludesGravel:false}); }`, loader: 'ts',
    }));
  } }],
});
const runtime = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`);
const sourceVersions = runtime.listAllVersions(data.source.proposal_json);
assert.equal(sourceVersions.length, 2);
assert.equal(data.dedra.franchise_id, data.model.franchise_id);
assert.equal(data.dedra.is_active, true);
assert.equal(data.model.current_revision_id, data.revision.id);
const now = new Date().toISOString();
const number = `PROP-${Date.now()}`;
const inputFields = ['customerInfo','poolSpecs','excavation','plumbing','electrical','drainage','masonry','waterFeatures','interiorFinish','customFeatures','tileCopingDecking','contractOverrides','manualAdjustments','retailAdjustments','historicalPricingAdjustment','pricingTierId','pricingTierName','warrantySections'];
const report = [];
const copies = sourceVersions.map(source => {
  let next = structuredClone(source);
  Object.assign(next, {
    proposalNumber: number, franchiseId: data.model.franchise_id,
    designerName: data.dedra.name, designerRole: data.dedra.role, designerCode: '5555',
    designerAuthUserId: data.dedra.auth_user_id, ownerAuthUserId: data.dedra.auth_user_id,
    contentRevision: 0, collaborationEnabled: false,
    pricingModelId: data.model.id, pricingModelName: data.model.name,
    pricingModelFranchiseId: data.model.franchise_id, pricingModelIsDefault: data.model.is_default,
    pricingModelRevisionId: data.revision.id, pricingModelRevisionNumber: data.revision.revision_number,
    pricingRevisionReview: null, status: 'draft', workflow: { status: 'draft', history: [] },
    createdDate: now, lastModified: now, versionLocked: false, versionLockedAt: null,
    versionSubmittedAt: null, versionSubmittedBy: null, versions: [],
    syncStatus: 'synced', syncMessage: 'Synced with cloud',
  });
  for (const field of ['cloudSaveBaseline','sharedPermission','currentOwnerName','calculationProfile','signedContract','contractSignature']) delete next[field];
  const pricing = runtime.buildCopyPricing(data.revision.pricing_json, next.pricingTierId);
  next = runtime.hydrateProposalEquipmentFromRevision(next, pricing);
  next.papDiscounts = runtime.normalizePapDiscounts(pricing.papDiscountRates);
  const result = runtime.withTemporaryPricingSnapshot(pricing, () => runtime.Engine.calculateCompleteProposal(next, next.papDiscounts));
  Object.assign(next, result);
  next = runtime.ensureProposalWorkflow(next);
  for (const field of inputFields) assert.deepEqual(next[field], source[field], `${source.versionName}: ${field} changed`);
  // Repricing may update catalog cost fields, while quantities and selected equipment stay intact.
  for (const [key, value] of Object.entries(source.equipment)) {
    if (value && typeof value === 'object') {
      const selected = Array.isArray(value) ? value : [value];
      const updated = Array.isArray(next.equipment[key]) ? next.equipment[key] : [next.equipment[key]];
      assert.equal(selected.length, updated.length);
      selected.forEach((item,index) => { if (item?.name) assert.equal(updated[index]?.name, item.name, `Equipment selection changed: ${key}`); });
    } else assert.deepEqual(next.equipment[key], value, `Equipment input changed: ${key}`);
  }
  assert.ok(Number.isFinite(next.totalCost) && next.totalCost > 0);
  assert.equal(next.status, 'draft');
  report.push({ versionId: next.versionId, name: next.versionName, originalTotal: source.totalCost, copiedTotal: next.totalCost, subtotal: next.subtotal, tier: next.pricingTierId,
    finish: pricing.interiorFinish.finishes.find(x=>x.id===next.interiorFinish.finishType),
    equipmentLines: next.costBreakdown.equipmentOrdered,
    customFeatures: next.costBreakdown.customFeatures,
    allInputSectionsVerified: inputFields,
  });
  return next;
});
const activeId = data.source.proposal_json.activeVersionId;
const active = copies.find(x=>x.versionId===activeId);
assert.ok(active);
const proposal = {...active, versions: copies.filter(x=>x.versionId!==activeId)};
assert.equal(runtime.listAllVersions(proposal).length, 2);
await writeFile(resolve(directory, 'prepared-proposal.json'), JSON.stringify(proposal,null,2));
await writeFile(resolve(directory, 'validation.json'), JSON.stringify({number,sourceHash:data.sourceHash,modelRevision:data.revision.id,versions:report},null,2));
console.log(JSON.stringify({number,versions:report},null,2));
