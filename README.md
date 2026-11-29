# Mini SAP O2C Stripe Payment Integration Simulator

An enterprise-grade **Order-to-Cash (O2C) & FI Accounts Receivable (FI-AR)** payment clearing workbench built with **NestJS**, **Prisma (SQLite)**, and **Stripe Checkout + Webhooks**. It models SAP S/4HANA FI-AR invoice lifecycle, outbound payment gateway calls, idempotent inbound webhook handling, atomic double-entry G/L clearing (`ACDOCA`), and full technical interface logging (`SLG1`).

---

## SAP-to-NestJS / Stripe Architecture Mapping

| SAP S/4HANA / ABAP Concept | Transaction / Object | NestJS / Prisma / Stripe Implementation |
| --- | --- | --- |
| **Customer Invoice Creation** | `FB70` / `VF01` / `BAPI_FI_AR_INVOICE_CREATE` | `POST /api/invoices` (`InvoicesController` / `InvoicesService`) |
| **Customer Invoice Display** | `VF03` / `FBL5N` (`BSID` Open, `BSAD` Cleared) | `GET /api/invoices`, `GET /api/invoices/:id`, Dashboard **Invoices (VF03)** tab |
| **Outbound Payment Gateway** | `SM59` RFC Dest + `CL_HTTP_CLIENT` | `POST /api/invoices/:id/pay` (`StripeOutboundService.createPaymentSession` -> Stripe Checkout Session) |
| **Inbound Webhook Endpoint** | `SICF` HTTP Handler + `STRUST` HMAC Check | `POST /api/webhooks/stripe` (`StripeWebhookController` with `rawBody: true` + `webhooks.constructEvent`) |
| **Webhook Idempotency Ledger** | `EDIDC` / `EDIDS` IDoc Control & Status | `WebhookEvent` (`providerEventId @unique`) checked & written inside atomic `$transaction` |
| **FI Clearing Posting** | `BAPI_ACC_DOCUMENT_POST` + `BKPF` / `BSEG` / `ACDOCA` | `FiClearingService.postPaymentClearing` creating `ClearingDocument` (`CLR-...`) + balanced `JournalEntry` rows (`DEBIT 101000-BANK-STRIPE`, `CREDIT 120000-AR-CUSTOMER`) |
| **G/L & Clearing Monitor** | `FBL3N` / `FB03` / `ACDOCA` | `GET /api/accounting/ledger`, Dashboard **FI Clearing Ledger (ACDOCA)** tab |
| **Application Interface Log** | `SLG1` / `SRT_MONI` (`BALHDR`) | `IntegrationLogService` (`OUTBOUND` / `INBOUND`) + `GET /api/logs`, Dashboard **Integration Monitor (SLG1)** tab |

---

## Zero-Config Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` (already pre-populated with safe placeholder keys for local build/tests; replace with your Stripe test keys for live Checkout testing):
   ```bash
   cp .env.example .env
   ```

3. **Run database migrations & seed sample open invoices:**
   ```bash
   npx prisma migrate dev
   npx prisma db seed
   ```
   This initializes SQLite at `prisma/dev.db` and idempotently seeds 3 `OPEN` invoices (`INV-2026-0001`, `INV-2026-0002`, `INV-2026-0003`).

4. **Start the NestJS development server:**
   ```bash
   npm run start:dev
   ```
   Open the SAP Fiori-style Integration Workbench at **http://localhost:3000**.

---

## Local Webhook Testing with Stripe CLI

To forward live Stripe Checkout events from your Stripe sandbox to the local NestJS webhook endpoint:

1. **Start the local webhook listener:**
   ```bash
   stripe listen --forward-to localhost:3000/api/webhooks/stripe
   ```
   Copy the `whsec_...` signing secret printed by `stripe listen` into `STRIPE_WEBHOOK_SECRET` in `.env` and restart `npm run start:dev`.

2. **Trigger a test Checkout completion event:**
   ```bash
   stripe trigger checkout.session.completed
   ```

---

## API Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` | Serves the zero-build SAP Fiori-style Monitor Dashboard (`public/index.html`) |
| `GET` | `/api/invoices` | Lists all FI-AR invoices ordered newest first |
| `GET` | `/api/invoices/:id` | Retrieves a single invoice by ID |
| `POST` | `/api/invoices` | Creates a new `OPEN` invoice (`customerName`, `customerCode`, `amountCents`, optional `currency`) |
| `POST` | `/api/invoices/:id/pay` | Creates a Stripe Checkout Session for an `OPEN`/`EXPIRED` invoice and transitions it to `PENDING_PAYMENT` |
| `GET` | `/api/accounting/ledger` | Returns `ClearingDocument` headers, balanced `JournalEntry` lines, and G/L account balances |
| `GET` | `/api/logs` | Returns `IntegrationLog` entries (supports optional `?direction=OUTBOUND\|INBOUND`) |
| `POST` | `/api/webhooks/stripe` | Verifies `stripe-signature` using raw request body and processes Stripe webhook events idempotently |

---

## Build & Verification Commands

```bash
# Compile TypeScript & NestJS bundle
npm run build

# Run Jest unit tests
npm test

# Run end-to-end integration tests (hermetic mocked outbound + real HMAC signed webhooks)
npm run test:e2e
```
