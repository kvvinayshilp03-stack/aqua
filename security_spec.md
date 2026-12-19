# Aqua Alert Security Specification

## 1. Data Invariants
1. Every document ID across `/farmers`, `/crops`, `/notifications`, `/cropSoilConfigs`, `/activityLogs`, and `/admins` must match `^[a-zA-Z0-9_-]+$` and be <= 128 chars.
2. Farmers can only read, create, update, or delete their own `/farmers/{farmerId}` profile (`farmerId == request.auth.uid`), and cannot self-assign `status: 'suspended'` or modify `status`.
3. A `/crops/{cropId}` document cannot exist without a valid `farmerId` matching `request.auth.uid` (and the parent `/farmers/{farmerId}` document must exist).
4. List queries on `/farmers`, `/crops`, `/notifications`, and `/activityLogs` strictly enforce `resource.data.farmerId == request.auth.uid` (or `actorId` / `uid`) unless `isAdmin()`.
5. Only verified email users (`request.auth.token.email_verified == true`) may access Firestore; only admins (`kvvinayshilp03@gmail.com` or `/admins/{uid}`) may mutate `/cropSoilConfigs`, `/admins`, or other farmers' records.
6. All `createdAt` and `updatedAt` timestamps must match `request.time`, and `createdAt` / `farmerId` / `uid` remain immutable on update.

## 2. Dirty Dozen Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read on `/farmers/farmer_1`.
2. Unverified email user creating `/farmers/user_1`.
3. Farmer creating `/farmers/other_uid` with someone else's UID.
4. Farmer creating `/farmers/farmer_1` with shadow field `isAdmin: true`.
5. Farmer updating `/farmers/farmer_1` to change `status` from `active` to `suspended` or injecting `role: 'admin'`.
6. Farmer creating `/crops/crop_1` with `farmerId: 'victim_uid'`.
7. Farmer creating `/crops/bad..id` (invalid path variable).
8. Farmer updating `/crops/crop_1` to reassign `farmerId` to another user.
9. Farmer listing `/crops` without scoping (`farmerId == request.auth.uid`) when not admin.
10. Farmer creating `/cropSoilConfigs/rice` (non-admin write).
11. Farmer mutating `/notifications/notif_1` after `deliveryStatus == 'acknowledged'` (terminal state lock).
12. Farmer creating `/admins/farmer_1` to escalate privileges.
