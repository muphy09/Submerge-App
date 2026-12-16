import type { Proposal } from '../types/proposal-new';

export const PROPOSAL_SAVE_CONFLICT_MESSAGE =
  'This proposal changed since it was opened. Reopen the latest proposal before saving. Your open edits have not replaced the saved proposal.';

/** A cloud baseline belongs to the entire proposal, including all its versions. */
export function withProposalCloudBaseline(proposal: Proposal, baseline: string): Proposal {
  return {
    ...proposal,
    cloudSaveBaseline: baseline,
    versions: (proposal.versions || []).map((version) => ({
      ...version,
      cloudSaveBaseline: baseline,
    })),
  };
}

export function getProposalCloudConflictReason(
  candidate: Partial<Proposal>,
  stored: Partial<Proposal> | null
): string | null {
  if (!stored) return candidate.cloudSaveBaseline ? PROPOSAL_SAVE_CONFLICT_MESSAGE : null;
  // Legacy local copies have no verified baseline. Reopen from the cloud rather
  // than guessing that their newer local timestamp makes their contents newer.
  if (!candidate.cloudSaveBaseline || !stored.cloudSaveBaseline) return PROPOSAL_SAVE_CONFLICT_MESSAGE;
  return candidate.cloudSaveBaseline === stored.cloudSaveBaseline
    ? null
    : PROPOSAL_SAVE_CONFLICT_MESSAGE;
}

/** The filter also closes the race between the fresh cloud read and the write. */
export async function writeProposalAtCloudBaseline(
  client: { from: (table: string) => any },
  row: Record<string, any>,
  baseline: string | null
) {
  const table = client.from('franchise_proposals');
  const result = baseline
    ? await table.update(row)
        .eq('proposal_number', row.proposal_number)
        .eq('franchise_id', row.franchise_id)
        .eq('updated_at', baseline)
        .select('updated_at')
    : await table.insert(row).select('updated_at');
  if (result.error?.code === '23505' || (!result.error && result.data?.length !== 1)) {
    return { ...result, error: { code: 'UNSAFE_PROPOSAL_OVERWRITE', message: PROPOSAL_SAVE_CONFLICT_MESSAGE } };
  }
  return result;
}
