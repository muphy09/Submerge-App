import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { getDefaultProposal } from '../../src/utils/proposalDefaults';
import { applyActiveVersion, createVersionFromProposal, listAllVersions, upsertVersionInContainer } from '../../src/utils/proposalVersions';
import { getProposalCloudConflictReason, withProposalCloudBaseline, writeProposalAtCloudBaseline } from '../../src/utils/proposalCloudSave';

test('a pricing acceptance on an older version cannot restore a removed manual chiller', async () => {
  const original = {
    ...getDefaultProposal(), proposalNumber: 'PROP-CLOUD-CONFLICT', versionId: 'original',
    activeVersionId: 'original', isOriginalVersion: true,
    customFeatures: { features: [{ name: 'chiller', materialCost: 3002.17, laborCost: 0, totalCost: 3002.17, source: 'manual' as const }], totalCost: 3002.17 },
  };
  const { container } = createVersionFromProposal(original, 'original', 'Version 2');
  const oldRead = withProposalCloudBaseline(container, '2026-11-18T15:00:00Z');
  const removed = { ...listAllVersions(oldRead)[0], customFeatures: { features: [], totalCost: 0 } };
  const newerCloud = withProposalCloudBaseline(upsertVersionInContainer(oldRead, removed, 'original'), '2026-11-18T15:01:00Z');
  const staleVersion2 = listAllVersions(oldRead)[1];
  const stalePricingAcceptance = upsertVersionInContainer(oldRead, {
    ...staleVersion2, pricingModelRevisionId: 'revision-10', lastModified: '2026-11-18T15:02:00Z',
  }, staleVersion2.versionId);
  expect(listAllVersions(stalePricingAcceptance)[1].customFeatures.features[0].name).toBe('chiller');
  expect(getProposalCloudConflictReason(stalePricingAcceptance, newerCloud)).toContain('changed since it was opened');
  const switched = applyActiveVersion({ ...newerCloud, activeVersionId: staleVersion2.versionId });
  expect(switched.cloudSaveBaseline).toBe(newerCloud.cloudSaveBaseline);
  expect(getProposalCloudConflictReason(switched, newerCloud)).toBeNull();
  const copied = createVersionFromProposal(newerCloud, 'original').newVersion;
  expect(copied.cloudSaveBaseline).toBe(newerCloud.cloudSaveBaseline);
  expect(copied.customFeatures.features).toEqual([]);
  expect(getProposalCloudConflictReason({ ...switched, cloudSaveBaseline: undefined }, newerCloud)).toBeTruthy();
  expect(getProposalCloudConflictReason(switched, null)).toBeTruthy();
});

test('cloud writes use an atomic timestamp condition and cannot upsert over a competing save', async () => {
  let cloud: any = { proposal_number: 'PROP-CLOUD-CONFLICT', franchise_id: 'isolated', updated_at: 'baseline-1', proposal_json: { chiller: false } };
  const requests: Array<{ method: string; url: URL }> = [];
  const client = createClient('http://127.0.0.1:54321', 'isolated-test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method || 'GET';
      requests.push({ method, url });
      const row = JSON.parse(String(init?.body || '{}'));
      if (method === 'POST' && cloud) return new Response(JSON.stringify({ code: '23505', message: 'duplicate' }), { status: 409 });
      if (method === 'PATCH' && url.searchParams.get('updated_at') !== `eq.${cloud?.updated_at}`) {
        return new Response('[]', { status: 200 });
      }
      cloud = row;
      return new Response(JSON.stringify([{ updated_at: row.updated_at }]), { status: 200 });
    } },
  });
  const row = { ...cloud, updated_at: 'baseline-2', proposal_json: { chiller: true } };
  const rejected = await writeProposalAtCloudBaseline(client, row, 'older-baseline');
  expect(rejected.error.code).toBe('UNSAFE_PROPOSAL_OVERWRITE');
  expect(cloud.proposal_json.chiller).toBe(false);
  expect(requests[0].method).toBe('PATCH');
  expect(requests[0].url.searchParams.get('franchise_id')).toBe('eq.isolated');
  const saved = await writeProposalAtCloudBaseline(client, row, 'baseline-1');
  expect(saved.error).toBeNull();
  expect(saved.data[0].updated_at).toBe('baseline-2');
  const duplicate = await writeProposalAtCloudBaseline(client, row, null);
  expect(duplicate.error.code).toBe('UNSAFE_PROPOSAL_OVERWRITE');
  cloud = null;
  const inserted = await writeProposalAtCloudBaseline(client, row, null);
  expect(inserted.error).toBeNull();
});
