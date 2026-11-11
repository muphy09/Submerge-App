import { normalizeUserCommissionRates, type UserCommissionRates } from './userCommissionRates';

export type UserRole = 'master' | 'owner' | 'admin' | 'bookkeeper' | 'designer';
export const PREVIEW_ROLES = {
  owner: 'Owner',
  admin: 'Admin',
  bookkeeper: 'Book Keeper',
  designer: 'Designer',
} as const;
export type PreviewRole = keyof typeof PREVIEW_ROLES;

export type UserSession = Partial<UserCommissionRates> & {
  userId?: string;
  userEmail?: string;
  userName?: string;
  franchiseId?: string;
  franchiseName?: string;
  franchiseCode?: string;
  role?: UserRole;
  passwordResetRequired?: boolean;
  appSessionId?: string;
  appSessionLeaseToken?: string;
  approvalMarginThresholdPercent?: number;
  discountAllowanceThresholdPercent?: number;
  alwaysRequireApproval?: boolean;
};

export type MasterImpersonation = {
  franchiseId: string;
  franchiseName?: string;
  franchiseCode?: string;
  actingRole?: PreviewRole;
  startedAt?: string;
};

export const SESSION_STORAGE_KEY = 'submerge-user-session';
export const MASTER_IMPERSONATION_KEY = 'submerge-master-impersonation';
export const REMOTE_SIGNOUT_NOTICE_KEY = 'submerge-remote-signout-notice';
export const DEFAULT_FRANCHISE_ID = 'default';
export const MASTER_IMPERSONATION_UPDATED_EVENT = 'submerge-master-impersonation-updated';
export const FRANCHISE_PREVIEW_READ_ONLY_MESSAGE = 'Live franchise data is read-only in Preview.';
export let sessionContextGeneration = 0;

function emitMasterImpersonationUpdate(impersonation: MasterImpersonation | null) {
  if (typeof window === 'undefined' || !window.dispatchEvent) return;
  window.dispatchEvent(
    new CustomEvent(MASTER_IMPERSONATION_UPDATED_EVENT, { detail: { impersonation } })
  );
}

export function readSession(): UserSession | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    const saved = raw ? JSON.parse(raw) as UserSession & { isTestAccount?: boolean } : null;
    // Discard cached sessions created by older versions for retired accounts.
    return saved?.isTestAccount ? null : saved;
  } catch (error) {
    console.warn('Unable to read saved session:', error);
    return null;
  }
}

export function saveSession(session: UserSession) {
  // Authentication restores and profile refreshes routinely rewrite the same
  // session. Only a change of authority invalidates in-flight proposal work.
  const identity = (value: UserSession | null) => JSON.stringify([
    value?.userId, value?.userEmail, value?.appSessionId, value?.role,
    value?.franchiseId,
  ]);
  if (identity(readSession()) !== identity(session)) sessionContextGeneration++;
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export function clearSession() {
  sessionContextGeneration++;
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(SESSION_STORAGE_KEY);
  // Shared proposal snapshots may contain internal costs. They are scoped to
  // the signed-in account and must not remain on this device after sign-out.
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('submerge.sharedProposalCache.v1.')) localStorage.removeItem(key);
  }
  if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase('submerge-shared-proposals-v1');
}

export function shouldShowRemoteSignoutNotice() {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(REMOTE_SIGNOUT_NOTICE_KEY) === '1';
}

export function markRemoteSignoutNotice() {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(REMOTE_SIGNOUT_NOTICE_KEY, '1');
}

export function clearRemoteSignoutNotice() {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(REMOTE_SIGNOUT_NOTICE_KEY);
}

export function readMasterImpersonation(): MasterImpersonation | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(MASTER_IMPERSONATION_KEY);
    const parsed = raw ? (JSON.parse(raw) as MasterImpersonation) : null;
    if (!parsed?.franchiseId) return null;
    return {
      ...parsed,
      actingRole: parsed.actingRole && Object.prototype.hasOwnProperty.call(PREVIEW_ROLES, parsed.actingRole)
        ? parsed.actingRole : 'owner',
    };
  } catch (error) {
    console.warn('Unable to read master impersonation:', error);
    return null;
  }
}

export function saveMasterImpersonation(impersonation: MasterImpersonation) {
  if (typeof localStorage === 'undefined') return;
  const previous = readMasterImpersonation();
  if (previous?.franchiseId !== impersonation.franchiseId ||
      previous?.actingRole !== (impersonation.actingRole || 'owner')) sessionContextGeneration++;
  localStorage.setItem(MASTER_IMPERSONATION_KEY, JSON.stringify(impersonation));
  emitMasterImpersonationUpdate(impersonation);
}

export function clearMasterImpersonation() {
  if (typeof localStorage === 'undefined') return;
  if (readMasterImpersonation()) sessionContextGeneration++;
  localStorage.removeItem(MASTER_IMPERSONATION_KEY);
  emitMasterImpersonationUpdate(null);
}

export function subscribeToMasterImpersonationUpdates(
  callback: (impersonation: MasterImpersonation | null) => void
) {
  if (typeof window === 'undefined' || !window.addEventListener) return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ impersonation: MasterImpersonation | null }>).detail;
    callback(detail?.impersonation ?? null);
  };
  window.addEventListener(MASTER_IMPERSONATION_UPDATED_EVENT, handler as EventListener);
  return () => window.removeEventListener(MASTER_IMPERSONATION_UPDATED_EVENT, handler as EventListener);
}

export function isMasterSession(): boolean {
  return (readSession()?.role || '').toLowerCase() === 'master';
}

export function getFranchisePreview() {
  return isMasterSession() ? readMasterImpersonation() : null;
}

export function assertLiveFranchiseMutationAllowed() {
  if (getFranchisePreview()) throw new Error(FRANCHISE_PREVIEW_READ_ONLY_MESSAGE);
}

export function canCreatePracticeProposal() {
  return Boolean(getFranchisePreview() && readSession()?.userId);
}

export function updateSession(partial: Partial<UserSession>): UserSession | null {
  const current = readSession() || {};
  const next = { ...current, ...partial };
  saveSession(next);
  return next;
}

export function getSessionFranchiseId(defaultValue: string = DEFAULT_FRANCHISE_ID) {
  const session = readSession();
  if ((session?.role || '').toLowerCase() === 'master') {
    const impersonation = readMasterImpersonation();
    if (impersonation?.franchiseId) return impersonation.franchiseId;
  }
  return session?.franchiseId || defaultValue;
}

export function getSessionUserName(defaultName = 'Designer') {
  const session = readSession();
  return session?.userName || session?.userEmail || defaultName;
}

export function getSessionRole(
  defaultRole: UserRole = 'designer'
): UserRole {
  const session = readSession();
  const role = session?.role;
  if (role === 'master') {
    const impersonation = readMasterImpersonation();
    if (impersonation?.franchiseId) {
      return (impersonation.actingRole || 'owner') as UserRole;
    }
    return 'master';
  }
  if (role === 'owner') return 'owner';
  if (role === 'admin') return 'admin';
  if (role === 'bookkeeper') return 'bookkeeper';
  if (role === 'designer') return 'designer';
  return defaultRole;
}

export function getSessionFranchiseCode() {
  const session = readSession();
  if ((session?.role || '').toLowerCase() === 'master') {
    const impersonation = readMasterImpersonation();
    if (impersonation?.franchiseCode) return impersonation.franchiseCode;
  }
  return session?.franchiseCode;
}

export function getSessionFranchiseName() {
  const session = readSession();
  if ((session?.role || '').toLowerCase() === 'master') {
    const impersonation = readMasterImpersonation();
    if (impersonation?.franchiseName) return impersonation.franchiseName;
  }
  return session?.franchiseName;
}

export function getSessionCommissionRates(): UserCommissionRates {
  return normalizeUserCommissionRates(readSession());
}

export function getSessionApprovalMarginThreshold(defaultValue = 18) {
  const value = Number(readSession()?.approvalMarginThresholdPercent);
  return Number.isFinite(value) ? value : defaultValue;
}

export function getSessionDiscountAllowanceThreshold(defaultValue = 18) {
  const value = Number(readSession()?.discountAllowanceThresholdPercent);
  return Number.isFinite(value) ? value : defaultValue;
}

export function getSessionAlwaysRequireApproval(defaultValue = false) {
  const value = readSession()?.alwaysRequireApproval;
  return typeof value === 'boolean' ? value : defaultValue;
}
