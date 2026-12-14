# Nostaldern Firestore Security Specification

## 1. Data Invariants
1. **Admin Authority**: Only verified admin (`request.auth.token.email == 'nguyenvanthat2345@gmail.com' && request.auth.token.email_verified == true`) or a UID present in `/admins/{uid}` may modify `studio_settings`, `seasonal_campaigns`, `date_overrides`, or read/manage all customer `bookings` and `galleries`.
2. **PII Isolation**: Customer PII (`customerName`, `customerPhone`, `location`) exists strictly inside `/bookings/{bookingCode}` and is readable only by `isAdmin()` or the authenticated `ownerUid`. Public calendar availability reads only `/booked_slots/{bookingCode}` which holds zero PII.
3. **Immutable Ownership & Timestamps**: On `bookings`, `booked_slots`, and `galleries`, `ownerUid`, `bookingCode`, and `createdAt` are immutable after creation; timestamps validate against `request.time`.
4. **Terminal State Protection**: Once a booking reaches `delivered` or `cancelled`, non-admin updates are strictly rejected.
5. **Strict Key & Size Bounds**: Every document write validates `isValidId()` on the path ID, `keys().hasAll(...)`, `keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update, and `.size()` limits on all strings and arrays.

## 2. Dirty Dozen Attack Payloads (All Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/studio_settings/main` to hijack `bankAccount` VietQR destination.
2. Unauthenticated `list` on `/bookings` to scrape customer phone numbers.
3. Authenticated non-admin `get` on another user's `/bookings/NS261201`.
4. Spoofed admin email with `email_verified == false` attempting to update `/seasonal_campaigns/tet`.
5. Shadow field injection (`isAdmin: true`) inside `/bookings/{id}` create payload.
6. Non-admin creating `/bookings/{id}` with `ownerUid` set to another user's UID.
7. Non-admin updating `/bookings/{id}` `paidAmount` or `status` directly to `deposited` (payment bypass).
8. Updating a `cancelled` or `delivered` booking as a non-admin.
9. Injecting a 2000-character string into `bookingCode` path ID (ID poisoning).
10. Injecting a 10KB string into `customerName` or `location` (Denial of Wallet).
11. Non-admin modifying `/galleries/{id}` `balancePaid` to `true` without admin verification.
12. Non-admin deleting `/booked_slots/{id}` to erase another customer's reservation.
