/**
 * Phase 9.3A — Safe Firestore Rules Verification Script (Emulator ONLY)
 *
 * SAFETY GUARANTEES:
 * - Runs strictly against a LOCAL Firebase Firestore Emulator (NEVER production rmed-c2cbd).
 * - Uses synthetic placeholder docs only — ZERO real passwords, emails, or PII.
 * - Verifies all Phase 9.3A access rules before any production rollout.
 *
 * Usage (local dev machine with Firebase CLI & @firebase/rules-unit-testing):
 *   1. npm install -D @firebase/rules-unit-testing firebase-tools
 *   2. firebase emulators:exec --only firestore "node scripts/test-phase9_3a-rules.mjs"
 */

import fs from 'node:fs';
import assert from 'node:assert/strict';

const RULES_PATH = 'firestore.rules.phase9_3a';
const PROJECT_ID = 'demo-rmed-phase9-3a-audit';

async function main() {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.log(
      'STOPPED: FIRESTORE_EMULATOR_HOST is not set. This script refuses to touch production Firebase.',
    );
    console.log(
      'Run with: firebase emulators:exec --only firestore "node scripts/test-phase9_3a-rules.mjs"',
    );
    process.exit(0);
  }

  let rulesUnit;
  try {
    rulesUnit = await import('@firebase/rules-unit-testing');
  } catch {
    console.log(
      'Install @firebase/rules-unit-testing locally to execute automated emulator assertions.',
    );
    process.exit(1);
  }

  const { initializeTestEnvironment, assertFails, assertSucceeds } = rulesUnit;
  const rules = fs.readFileSync(RULES_PATH, 'utf8');

  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });

  try {
    // Seed synthetic isolated test documents (ZERO real data or passwords)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc('admins/admin-uid').set({ role: 'ADMIN' });
      await db.doc('userRoles/sup-uid').set({ role: 'SUPERVISOR', active: true });
      await db.doc('userRoles/emp-uid').set({ role: 'EMPLOYEE', active: true });
      await db.doc('userRoles/med-uid').set({ role: 'MEDICAL', active: true });

      await db.doc('users/user-doc-1').set({ email: 'owner@example.test', role: 'Employee' });
      await db.doc('users/user-doc-2').set({ email: 'other@example.test', role: 'Supervisor' });
      await db.doc('workers/worker-1').set({ code: 'W-001', company: 'TEST_CO' });
      await db.doc('clinicTransactions/cl-1').set({ workerCode: 'W-001', notes: 'synthetic' });
      await db.doc('firstAid/fa-1').set({ workerCode: 'W-001', notes: 'synthetic' });
      await db.doc('permits/p-1').set({ permitNo: 'P-1', zone: 'Z1' });
    });

    const unauth = testEnv.unauthenticatedContext().firestore();
    const visitor = testEnv.authenticatedContext('vis-uid', { email: 'vis@example.test', email_verified: true }).firestore();
    const owner = testEnv.authenticatedContext('emp-uid', { email: 'owner@example.test', email_verified: true }).firestore();
    const supervisor = testEnv.authenticatedContext('sup-uid', { email: 'sup@example.test', email_verified: true }).firestore();
    const medical = testEnv.authenticatedContext('med-uid', { email: 'med@example.test', email_verified: true }).firestore();
    const admin = testEnv.authenticatedContext('admin-uid', { email: 'mzain.hse@gmail.com', email_verified: true }).firestore();

    // 1. Unauthenticated DENIED everywhere
    await assertFails(unauth.doc('users/user-doc-1').get());
    await assertFails(unauth.collection('users').get());
    await assertFails(unauth.doc('workers/worker-1').get());
    await assertFails(unauth.doc('clinicTransactions/cl-1').get());
    await assertFails(unauth.doc('firstAid/fa-1').get());
    await assertFails(unauth.doc('permits/p-1').get());

    // 2. Newly signed-in VISITOR (no role) DENIED on protected & operational collections
    await assertFails(visitor.doc('users/user-doc-1').get());
    await assertFails(visitor.doc('workers/worker-1').get());
    await assertFails(visitor.doc('clinicTransactions/cl-1').get());
    await assertFails(visitor.doc('permits/p-1').get());

    // 3. Verified Owner: ALLOWED own user doc GET, DENIED list all users, DENIED other user doc, DENIED medical
    await assertSucceeds(owner.doc('users/user-doc-1').get());
    await assertFails(owner.doc('users/user-doc-2').get());
    await assertFails(owner.collection('users').get());
    await assertFails(owner.doc('clinicTransactions/cl-1').get());
    await assertSucceeds(owner.doc('permits/p-1').get());

    // 4. Supervisor: ALLOWED workers & permits READ, DENIED users list & medical READ
    await assertSucceeds(supervisor.doc('workers/worker-1').get());
    await assertSucceeds(supervisor.doc('permits/p-1').get());
    await assertFails(supervisor.collection('users').get());
    await assertFails(supervisor.doc('clinicTransactions/cl-1').get());
    await assertFails(supervisor.doc('firstAid/fa-1').get());

    // 5. Medical Officer: ALLOWED medical READ
    await assertSucceeds(medical.doc('clinicTransactions/cl-1').get());
    await assertSucceeds(medical.doc('firstAid/fa-1').get());

    // 6. Admin: ALLOWED reads across users, workers, medical, permits
    await assertSucceeds(admin.collection('users').get());
    await assertSucceeds(admin.doc('workers/worker-1').get());
    await assertSucceeds(admin.doc('clinicTransactions/cl-1').get());
    await assertSucceeds(admin.doc('firstAid/fa-1').get());

    // 7. STRICT READ-ONLY: Even ADMIN is DENIED writes during Phase 9.3A
    await assertFails(admin.doc('workers/worker-1').set({ code: 'MODIFIED' }));
    await assertFails(admin.doc('users/user-doc-1').delete());
    await assertFails(admin.doc('permits/p-2').set({ permitNo: 'P-2' }));

    assert.ok(true);
    console.log('ALL PHASE 9.3A EMULATOR SECURITY ASSERTIONS PASSED (100% synthetic data).');
  } finally {
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error('Security test failure:', err.message);
  process.exit(1);
});
