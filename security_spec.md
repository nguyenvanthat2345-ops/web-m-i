# Nostaldern Firestore Security Specification (Fortress Hardened)

## 1. Data Invariants
1. **Admin Authority**: Only verified studio owner admin (`request.auth.token.email == 'nguyenvanthat2345@gmail.com' && request.auth.token.email_verified == true`) or a verified UID present in `/admins/{uid}` may modify `studio_settings`, `site_content`, `portfolio_items`, `promo_codes`, `packages`, `seasonal_campaigns`, `date_overrides`, or read/manage all customer `bookings`, `galleries`, and `chat_threads`.
2. **PII Isolation**: Customer PII (`customerName`, `customerPhone`, `location`) exists strictly inside `/bookings/{bookingCode}` and is readable only by `isAdmin()` or the authenticated `ownerUid`. Internal slot claims in `/booked_slots/{slotKey}` (which store `bookingCode` and `ownerUid`) are readable only by `isAdmin()` or the authenticated `ownerUid`. Public calendar availability reads only `/slot_availability/{date}_{slotId}` which holds strictly `{ date, slotId, status, updatedAt }` with zero PII, zero `bookingCode`, and zero `ownerUid`.
3. **Immutable Ownership & Timestamps**: On `bookings`, `booked_slots`, and `galleries`, `ownerUid`, `bookingCode`, and `createdAt` are immutable after creation; timestamps validate against `request.time`.
4. **Terminal State Protection**: Once a booking reaches `delivered` or `cancelled`, non-admin updates are strictly rejected. Once a gallery reaches `selectionLocked == true`, non-admin selection edits are strictly rejected.
5. **Safe URL Schemes**: All stored URL fields (`logoUrl`, `heroCoverUrl`, `imageUrl`, `zaloUrl`, `tiktokUrl`, `qrImageUrl`, `beforeAfterRawUrl`, `beforeAfterRetouchUrl`, `heroImage`, `driveFolderUrl`) MUST be empty or start strictly with `https://` or `/assets/` — rejecting `javascript:`, `data:`, and insecure schemes.
6. **Live Chat Integrity & Master Gate**: `chat_threads` customer updates cannot mutate identity fields (`customerName`, `customerPhone`, `bookingCode`) or inflate `unreadByAdmin` by more than `+1` per write; `messages` creation enforces parent thread `exists()` Master Gate after static validation.
7. **Strict Key & Size Bounds**: Every document write validates `isValidId()` on the path ID, `keys().hasAll(...)` + `keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update, and `.size()` limits on all strings and arrays.

## 2. Dirty Dozen+ Attack Payloads (All Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/studio_settings/main` to hijack `bankAccount` VietQR destination.
2. Unauthenticated `list` on `/bookings` or `/chat_threads` to scrape customer phone numbers.
3. Authenticated non-admin `get` on another user's `/bookings/NS261201` or `/galleries/NS261201`.
4. Spoofed admin email with `email_verified == false` attempting to update `/seasonal_campaigns/tet`.
5. Shadow field injection (`isAdmin: true` or `balancePaid: true`) inside `/bookings/{id}` create payload.
6. Non-admin creating `/bookings/{id}` with `ownerUid` set to another user's UID.
7. Non-admin updating `/bookings/{id}` `paidAmount`, `processedBankRefs`, or `status` directly to `deposited` (payment bypass).
8. Updating a `cancelled` or `delivered` booking as a non-admin.
9. Injecting a 2000-character string into `bookingCode` path ID (ID poisoning).
10. Injecting a `javascript:alert(1)` URL into `site_content.logoUrl` or `portfolio_items.imageUrl` (stored XSS).
11. Customer mutating `customerPhone` or jumping `unreadByAdmin` from `1` to `199` on `/chat_threads/{threadId}`.
12. Creating an orphaned `/chat_threads/{nonexistent}/messages/{msgId}` document when parent thread does not exist.
13. Non-admin modifying `/galleries/{id}` `balancePaid` to `true` without admin verification.
14. Non-admin deleting `/booked_slots/{id}` to erase another customer's reservation.

## 3. Public Calendar Migration Contract
1. The final rules MUST keep public reads on `/slot_availability/{date}_{slotId}` only. Never restore public `list` access to `/booked_slots`, because those documents contain `bookingCode` and `ownerUid`.
2. Deploy the Worker and the Web Client before the hardened rules. The Worker dual-writes both slot collections during migration. The new Web Client reads `slot_availability` first and uses `booked_slots` only as a temporary compatibility fallback while the old public-read rules remain active.
3. Before deploying the hardened rules, idempotently backfill every active future slot from `booked_slots` to `slot_availability` and verify the resulting counts/keys. A successful empty read of `slot_availability` is authoritative after hardened rules are active; the old collection is then expected to deny public reads.
4. If both calendar reads fail, the new client MUST fail closed for its visible 21-day booking horizon so a permission/network error cannot render occupied slots as available.
5. Hardened rules deployment waits until the new Web Client is live and older client sessions have refreshed/drained. Old cached clients that still read `booked_slots` cannot be made compatible with hardened rules without exposing internal slot fields; if the old client cannot be drained, keep the old rules until a safe cutover window.
