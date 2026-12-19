/**
 * Security Rules Test Specification for Aqua Alert
 * Verifies that all Dirty Dozen payloads are denied under firestore.rules.
 */

export const dirtyDozenPayloads = [
  { name: '1. Unauthenticated read on /farmers', path: '/farmers/farmer_1', op: 'get', auth: null, expected: 'PERMISSION_DENIED' },
  { name: '2. Unverified email creating farmer profile', path: '/farmers/u1', op: 'create', auth: { uid: 'u1', token: { email_verified: false } }, expected: 'PERMISSION_DENIED' },
  { name: '3. Cross-user farmer creation', path: '/farmers/victim', op: 'create', auth: { uid: 'attacker', token: { email_verified: true } }, expected: 'PERMISSION_DENIED' },
  { name: '4. Shadow field injection on farmer create', path: '/farmers/u1', op: 'create', payload: { isAdmin: true }, expected: 'PERMISSION_DENIED' },
  { name: '5. Self-status tampering on farmer update', path: '/farmers/u1', op: 'update', payload: { status: 'suspended' }, expected: 'PERMISSION_DENIED' },
  { name: '6. Spoofed farmerId on crop create', path: '/crops/c1', op: 'create', auth: { uid: 'attacker', token: { email_verified: true } }, payload: { farmerId: 'victim' }, expected: 'PERMISSION_DENIED' },
  { name: '7. Path poisoning ID on crop create', path: '/crops/bad.id!', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: '8. FarmerId reassignment on crop update', path: '/crops/c1', op: 'update', payload: { farmerId: 'other' }, expected: 'PERMISSION_DENIED' },
  { name: '9. Unscoped list query on crops by non-admin', path: '/crops', op: 'list', expected: 'PERMISSION_DENIED' },
  { name: '10. Non-admin write to cropSoilConfigs', path: '/cropSoilConfigs/rice', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: '11. Mutating terminal acknowledged notification', path: '/notifications/n1', op: 'update', existing: { deliveryStatus: 'acknowledged' }, expected: 'PERMISSION_DENIED' },
  { name: '12. Self-admin escalation in /admins', path: '/admins/u1', op: 'create', expected: 'PERMISSION_DENIED' },
];
