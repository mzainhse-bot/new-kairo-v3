import { normalizeLegacyRole, type LegacyRole } from './legacyFirebase';

/**
 * Legacy plaintext password field names discovered in login_640e9653.html.
 * NEVER imported, logged, copied, or migrated into New Kairo V3.
 */
const FORBIDDEN_PLAINTEXT_PASSWORD_FIELDS = [
  'pass',
  'password',
  'pwd',
  'passWord',
  'userPass',
] as const;

export interface LegacyAccountMappingPlan {
  legacyCollection: string;
  legacyDocId: string;
  emailNormalized: string;
  displayName: string;
  company: string;
  legacyDeclaredRole: string;
  mappedTargetRole: LegacyRole;
  /** Always starts as VISITOR until linked to a verified Firebase Auth UID and approved by ADMIN. */
  effectiveRoleUntilApproved: 'VISITOR';
  firebaseAuthUid: string | null;
  strippedPasswordFieldCount: number;
  mappingStatus: 'PENDING_ADMIN_REVIEW' | 'MISSING_EMAIL_BLOCKED';
}

/**
 * Converts a legacy V2 user document into a safe, password-free migration review record.
 * Never imports plaintext passwords and never grants elevated roles automatically.
 */
export function buildSafeAccountMappingEntry(
  legacyCollection: string,
  legacyDocId: string,
  raw: Record<string, unknown>,
): LegacyAccountMappingPlan {
  let strippedPasswordFieldCount = 0;
  for (const k of FORBIDDEN_PLAINTEXT_PASSWORD_FIELDS) {
    if (k in raw && raw[k] !== undefined && raw[k] !== null && String(raw[k]) !== '') {
      strippedPasswordFieldCount += 1;
    }
  }

  const emailRaw =
    raw.email ?? raw.Email ?? raw.EMAIL ?? raw.userEmail ?? '';
  const emailNormalized = String(emailRaw || '').trim().toLowerCase();
  const displayName = String(
    raw.name ?? raw.fullName ?? raw.userName ?? '',
  ).trim();
  const company = String(raw.company ?? raw.contractor ?? '').trim();
  const legacyDeclaredRole = String(raw.role ?? '').trim();

  return {
    legacyCollection,
    legacyDocId,
    emailNormalized,
    displayName,
    company,
    legacyDeclaredRole,
    mappedTargetRole: normalizeLegacyRole(legacyDeclaredRole),
    effectiveRoleUntilApproved: 'VISITOR',
    firebaseAuthUid: null,
    strippedPasswordFieldCount,
    mappingStatus: emailNormalized ? 'PENDING_ADMIN_REVIEW' : 'MISSING_EMAIL_BLOCKED',
  };
}
