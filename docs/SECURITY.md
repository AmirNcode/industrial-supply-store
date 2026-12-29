# TEMEX security

Staff, customers and sales reps sign in separately. Check the session and permission for the
specific record on the server. Keep the same protections in both languages.

| What is at risk | Who could misuse it | Current protection |
| --- | --- | --- |
| Staff pages and changes | A signed-out visitor | Normal mode redirects to sign-in before returning staff data. Demo mode allows viewing. `assertAdminWrite` blocks demo writes. |
| Customer accounts | Someone trying another buyer's email | Email codes expire and have a limited number of attempts. Password changes invalidate earlier sessions. |
| Customer records and orders | A rep acting outside their assignment | Queries check the signed-in rep's access. A rep can reset a password only for an account they created that has never chosen its own password. |
| Order and invoice details | Someone with a forwarded pay link | A link grants access to one order and its invoice. Staff can replace it to invalidate the old link. The pay page sends no referrer. |
| Uploaded receipts | A link holder trying to read earlier uploads | The link allows uploads only for that order. Reading a receipt requires authorized staff, the signed-in customer or an authorized rep. Files stay in private storage. |
| Payment status, invoice numbers and stock | A buyer or rep submitting a receipt | Uploading starts review. Only staff confirm payment. Confirmation assigns the invoice number and sells held stock in one transaction. |
| Signed-in and payment pages | Another site embedding the page | Browser security headers prevent framing on protected routes. |

## When changing a flow

- Keep customer details out of session replay with `ReplayBlocked`. Update both URL filters in
  `src/lib/statsTracker.ts` for any new address containing a private key.
- Treat pay links as private. Keep them and receipt contents out of reports and handoffs.
- Use synthetic accounts and orders in an isolated local database for verification.

## References

- [Architecture](ARCHITECTURE.md#three-independent-auth-systems) covers sessions, rep access,
  pay links and receipt handling. See `src/lib/admin.ts`, `src/lib/session.ts`, `src/lib/repSession.ts`
  and `src/db/customerQueries.ts`.
- [Payment processing](../src/db/paymentProofQueries.ts) separates uploads from confirmation.
- [Admin access tests](../e2e/admin-gate.spec.ts) check redirects and response bodies.
  [Header tests](../e2e/security-headers.spec.ts) cover framing and referrer policy.
