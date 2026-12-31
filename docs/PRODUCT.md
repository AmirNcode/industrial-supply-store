# Product

TEMEX is an industrial parts catalog for the Iranian market, in Persian and English with full right-to-left
support. Buyers browse dense specification tables, filter by specification and send their cart as an order.
Staff handle quotes and confirm bank transfers. Sources are [README](../README.md),
[architecture](ARCHITECTURE.md) and [project rules](../PROJECT-RULES.md).

## Who uses it

| Who | Where | Reference |
| --- | --- | --- |
| Visitors and guest buyers | catalog, cart, checkout, pay link, tracking | `src/app/[locale]/` |
| Customers with accounts | `/account` for orders, addresses and passwords | `e2e/account-signup.spec.ts` |
| Sales reps | `/rep` portal for their own customers and orders | `e2e/sales-rep-flow.spec.ts` |
| Staff | `/admin` for orders, reps, customers, products, settings and emails | `e2e/order-admin-flow.spec.ts` |

## Key journeys

1. **Find a part.** The home page shows each top category with its first five families, pinned ones first
   (`src/lib/homeTiles.ts`). Category pages (`/c/`) lead to family tables (`/f/`). A subcategory with one family
   opens its table directly. Search and specification
   filters narrow the results.
   Keep part selection inside the family table. Dedicated product addresses are still a proposal.
2. **Quick order.** A buyer pastes one part number per line with a comma and the quantity, then adds all
   of them to the cart (`src/app/[locale]/quick-order/page.tsx`).
3. **Check out.** Priced stock can be paid for immediately. Staff quote unpriced stock and back orders.
   In a mixed cart the buyer can split the order or wait for a single quote. Without the required rate
   and seller details, the whole cart waits for staff. A pro forma invoice (pish-factor) starts a
   24-hour payment window. See `src/lib/checkoutSplit.ts` and `e2e/guest-checkout.spec.ts`.
4. **Pay.** Payment is by bank transfer only. The customer or their rep uploads a receipt, which moves the
   order to confirming payment. Only staff confirm it. Confirmation assigns the invoice number and sells
   the held stock. Staff then move the order through preparing, shipped and delivered (`src/lib/orders.ts`).
5. **Track.** A guest tracks an order with its reference plus email at `/track`. A customer sees orders in
   the account. Invoices print in either language (`/invoice/[ref]`).
6. **Sell as a rep.** A rep orders for a customer on their own list or an unassigned one, sends the pay
   link and earns commission on delivered orders. Sales and commission come from one definition in
   `src/db/repMoney.ts`.
7. **Run the catalog.** Staff edit families, columns and products in `/admin/products` or upload a CSV.
   Visibility is the only publication step. See "Admin editing conventions" in [architecture](ARCHITECTURE.md).

## Bilingual catalog

- Persian is the default language. The root redirects to `/fa` and English is at `/en` (README).
- The interface's own words come from `src/lib/i18n.ts` in both languages. `src/lib/i18n.test.ts` fails on
  a missing key or a Persian key left in English. Checkout and account wording lives in `src/lib/i18nCheckout.ts`.
- Catalog content is shown exactly as staff entered it (`pick` in `src/lib/locale.ts`). An empty Persian
  field shows the current English. The site never machine-translates, copies or clears staff text.
  Held by `e2e/persian-content.spec.ts`.
- Specification values have one field and read the same in both languages, so a filter link means the
  same thing to every reader.
- Persian search words live in `src/lib/searchAliases.ts` and are never displayed. Persian spelling
  variants are folded at query time in `src/lib/searchText.ts`.
- Prices show in Rial or USD by a global setting, or by language when it is set to both.

## Out of scope

- Payment other than bank transfer, and refunds or restocking after payment (`src/lib/orders.ts`).
- SMS and delivery charges on documents (architecture "Known gaps").
- Separate product pages or product addresses. Phase 2 is planned and not authorized (project rules).
- Bookkeeping, tax filings and payroll. Finance in the site means order money only (project rules).
- Translating staff-entered catalog content.
