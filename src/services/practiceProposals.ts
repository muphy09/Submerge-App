import type { Proposal } from '../types/proposal-new';
import { assertProposalContext, captureProposalContext, proposalCacheEnvironment } from './proposalContext';
import { canCreatePracticeProposal, getFranchisePreview, readSession } from './session';

const PREFIX = 'PRACTICE-';
const STORE = 'proposals';

type PracticeRecord = { scope: string; proposal: Proposal };

export function isPracticeProposalNumber(number?: string | null) {
  return String(number || '').trim().toUpperCase().startsWith(PREFIX);
}

export function newPracticeProposalNumber() {
  return PREFIX + crypto.randomUUID();
}

function getScope() {
  const preview = getFranchisePreview();
  const userId = readSession()?.userId;
  if (!preview || !userId || !canCreatePracticeProposal()) return null;
  return JSON.stringify([proposalCacheEnvironment(), userId, preview.franchiseId, preview.actingRole]);
}

async function useStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const context = captureProposalContext();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('submerge-practice-proposals', 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore(STORE);
      store.createIndex('scope', 'scope');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    assertProposalContext(context);
    const result = await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || new Error('Practice proposal storage was interrupted.'));
    });
    assertProposalContext(context);
    return result;
  } finally {
    db.close();
  }
}

export async function listPracticeProposals(): Promise<Proposal[]> {
  const scope = getScope();
  if (!scope) return [];
  const records: PracticeRecord[] = await useStore('readonly', (store) => store.index('scope').getAll(scope));
  return records.map(({ proposal }) => proposal);
}

export async function getPracticeProposal(number: string): Promise<Proposal | null> {
  const scope = getScope();
  if (!scope) return null;
  const record: PracticeRecord | undefined = await useStore('readonly', (store) => store.get([scope, number]));
  return record?.proposal || null;
}

export async function savePracticeProposal(proposal: Proposal & { lastModified: string }) {
  const scope = getScope();
  const preview = getFranchisePreview();
  if (!scope || !isPracticeProposalNumber(proposal.proposalNumber) ||
      proposal.franchiseId !== preview?.franchiseId || proposal.collaborationEnabled ||
      proposal.sharedPermission || proposal.status !== 'draft') {
    throw new Error('Practice proposals can only be saved as drafts in the current preview.');
  }
  const local = { ...proposal, syncStatus: undefined, syncMessage: undefined };
  await useStore('readwrite', (store) => store.put({ scope, proposal: local }, [scope, local.proposalNumber]));
  return local;
}

export async function deletePracticeProposal(number: string) {
  const scope = getScope();
  if (!scope) throw new Error('Open the franchise preview to delete this practice proposal.');
  await useStore('readwrite', (store) => store.delete([scope, number]));
}
