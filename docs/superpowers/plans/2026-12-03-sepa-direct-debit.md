# SEPA Direct Debit Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Export all open direct-debit invoices as one pain.008.001.08 file for VR-OnlineBanking,
remember which invoices were exported, and edit recipients (including bank details) in a dialog.

**Architecture:** Bank details live on `InvoiceRecipient`; club (creditor) details in one
`SystemSetting`. A `DirectDebitExport` row per downloaded file links its invoices. Validation and
text helpers are shared (`shared/src/sepa.ts`, wrapping the `sepa` npm library); the XML is built
in the backend with the same library and checked against the official XSD in tests.

**Tech Stack:** Express 5, Prisma 7 / SQLite, Vue 3 + PrimeVue 5, Vitest, WebdriverIO, `sepa`
3.x, `xmllint-wasm` (tests only).

**Spec:** `docs/superpowers/specs/2026-12-02-sepa-direct-debit-design.md`

## Global Constraints

- Format pain.008.001.08, SEPA `CORE`, `SeqTp` `RCUR`, `BtchBookg` `false`, no postal addresses.
- Purpose: `RE <invoice number> <invoice title>`, transliterated, max 140 characters.
- `EndToEndId`: invoice number without whitespace (`12 / 2026` → `12/2026`).
- `MsgId`: `MVD-DD-<export id>-<yyyyMMddHHmmss>`.
- Names max 70 characters; mandate reference 1–35 characters of `A–Z a–z 0–9 + ? / - : ( ) . , '`
  and space.
- Migrations: only nullable columns / new tables (safe for the production database).
- `SystemSetting` key `directDebitCreditor`, JSON `{ name, iban, bic, creditorId }`.
- Exporting never changes `paid`. "In an export" ≠ paid.
- UI copy is English; amounts and dates in German format (existing `utils/format.ts`).
- After every task: `npm run lint && npm run test:unit && npm run test:integration`.
- `sepa` goes into `backend` **and** `frontend` `dependencies` (the production image installs
  only backend dependencies; `shared/` has no install of its own).

## Review Focus

1. IBAN pasted with spaces and lower case (`de89 3704 0044 0532 0130 00`) is accepted and stored
   as `DE89370400440532013000` — tested in Task 1 and Task 2.
2. Names and titles with umlauts, `ß`, `&`, accents or emoji still give a file that validates
   against the XSD — tested in Task 4.
3. Two tabs / a double click export the same invoices: the second request gets 409 and no invoice
   is in two exports — tested in Task 5.
4. An exported invoice that is later cancelled, revised with direct debit off, or revised with a
   new amount stays out of Open and keeps its export (detail shows the amount in the file) —
   tested in Task 5.
5. Clearing a recipient's IBAN in the dialog after an export makes the next open invoice of that
   recipient unselectable but does not touch past exports — tested in Task 5.

---

### Task 1: Shared SEPA helpers and the `sepa` dependency

**Files:**
- Create: `shared/src/sepa.ts`
- Modify: `shared/src/index.ts` (types below), `backend/package.json`, `frontend/package.json`,
  `package-lock.json`
- Test: `backend/src/__tests__/unit/sepa.test.ts`

**Interfaces:**
- Produces (in `shared/src/index.ts`):
  ```ts
  /** Bank details as edited in forms; '' when unset. */
  export interface BankDetails {
    accountHolder: string; iban: string; bic: string;
    mandateReference: string; mandateSignatureDate: string; // YYYY-MM-DD
  }
  export interface DirectDebitCreditor { name: string; iban: string; bic: string; creditorId: string }
  ```
  `InvoiceRecipientDto` gains `accountHolder`, `iban`, `bic`, `mandateReference`,
  `mandateSignatureDate`, each `string | null`.
- Produces (in `shared/src/sepa.ts`):
  - `normalizeIban(value: string): string` — upper case, all whitespace removed
  - `isValidIban(value: string): boolean` — normalizes, then `SEPA.validateIBAN`
  - `isValidCreditorId(value: string): boolean` — normalizes like IBAN, then `SEPA.validateCreditorID`
  - `isValidBic(value: string): boolean` — `/^[A-Z0-9]{8}([A-Z0-9]{3})?$/` after upper-casing
  - `normalizeBankDetails(d: BankDetails): BankDetails` — trims all, `normalizeIban` on iban,
    upper-cases bic
  - `validateBankDetails(d: BankDetails, complete: boolean, today: string): string | null` —
    expects normalized input; `today` is `YYYY-MM-DD`
  - `bankDetailsComplete(r: Pick<InvoiceRecipientDto, 'accountHolder'|'iban'|'mandateReference'|'mandateSignatureDate'>): boolean`
  - `validateCreditor(c: DirectDebitCreditor): string | null`
  - `toSepaText(value: string, maxLength: number): string`
  - `defaultCollectionDate(today: string): string` — both `YYYY-MM-DD`
  - `MAX_SEPA_NAME_LENGTH = 70`, `MAX_SEPA_PURPOSE_LENGTH = 140`, `MAX_MANDATE_REFERENCE_LENGTH = 35`

- [ ] **Step 1: Add the dependency**

Run: `npm install sepa@^3.1.0 --workspace=backend --workspace=frontend`
Expected: both `package.json` files list `sepa`; lockfile updated.

- [ ] **Step 2: Write the failing tests** in `backend/src/__tests__/unit/sepa.test.ts`
  (import from `../../../../shared/src/sepa.js`, like `invoiceTotals.test.ts`):

```ts
it('normalizes a pasted IBAN', () =>
  expect(normalizeIban(' de89 3704 0044 0532 0130 00 ')).toBe('DE89370400440532013000'));
it('accepts a valid and rejects a wrong-checksum IBAN', () => {
  expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
  expect(isValidIban('DE88370400440532013000')).toBe(false);
});
it('validates creditor ids', () => {
  expect(isValidCreditorId('DE98ZZZ09999999999')).toBe(true);
  expect(isValidCreditorId('DE97ZZZ09999999999')).toBe(false);
});
it('accepts 8 and 11 character BICs only', () => {
  expect(isValidBic('GENODEF1S02')).toBe(true);
  expect(isValidBic('genodef1')).toBe(true);
  expect(isValidBic('GENODEF1S0')).toBe(false);
});
// validateBankDetails, with TODAY = '2026-12-03' and a complete valid VALID object:
//  complete=true:  VALID → null; accountHolder '' → 'Account holder is required';
//                  iban '' → 'IBAN is required'; mandateReference '' → 'Mandate reference is required';
//                  mandateSignatureDate '' → 'Mandate signature date is required'
//  complete=false: all '' → null; iban 'DE88370400440532013000' → 'IBAN is invalid'
//  both:           bic 'XX' → 'BIC is invalid';
//                  mandateReference 'MV_007' → 'Mandate reference contains characters SEPA does not allow';
//                  mandateReference of 36 chars → 'Mandate reference must be at most 35 characters';
//                  accountHolder of 71 chars → 'Account holder must be at most 70 characters';
//                  mandateSignatureDate '2026-02-30' → 'Mandate signature date is invalid';
//                  mandateSignatureDate '2026-12-04' → 'Mandate signature date must not be in the future'
it('transliterates to the SEPA character set', () => {
  expect(toSepaText('Müller-Lüdenscheidt & Söhne', 70)).toBe('Mueller-Luedenscheidt Soehne');
  expect(toSepaText('Straße Zoë 🎵 Café', 70)).toBe('Strasse Zoe Cafe');
  expect(toSepaText('a'.repeat(150), 140)).toHaveLength(140);
});
it('defaults the collection date to the third day, skipping weekends', () => {
  expect(defaultCollectionDate('2026-12-03')).toBe('2026-12-07'); // Thu → Sun → Mon
  expect(defaultCollectionDate('2026-12-01')).toBe('2026-12-04'); // Tue → Fri
  expect(defaultCollectionDate('2026-12-02')).toBe('2026-12-07'); // Wed → Sat → Mon
});
// bankDetailsComplete: true only when accountHolder, iban, mandateReference, mandateSignatureDate are non-empty
// validateCreditor: name/iban/creditorId required ('Club name is required', 'Club IBAN is required',
//   'Creditor ID is required'), 'Club IBAN is invalid', 'Creditor ID is invalid', 'BIC is invalid'
```

- [ ] **Step 3: Run to verify they fail**

Run: `npm run test:unit --workspace=backend -- sepa`
Expected: FAIL (module not found).

- [ ] **Step 4: Implement `shared/src/sepa.ts` and the types**

`toSepaText`: replace `ä ö ü Ä Ö Ü ß` with `ae oe ue Ae Oe Ue ss`, then `normalize('NFD')` and
drop combining marks (`\p{M}`), replace every character outside `[A-Za-z0-9 +?/\-:().,']` with a
space, collapse runs of spaces, trim, cut to `maxLength`, trim the end again. Dates are compared
as `YYYY-MM-DD` strings; validity like `parseCalendarDay` (reject impossible days).

- [ ] **Step 5: Run to verify they pass**

Run: `npm run test:unit --workspace=backend -- sepa`
Expected: PASS.

- [ ] **Step 6: Verify and commit**

Run: `npm run lint && npm run test:unit && npm run test:integration` — all green.

```bash
git add shared backend/package.json frontend/package.json package-lock.json backend/src/__tests__/unit/sepa.test.ts
git commit -m "feat: add shared SEPA validation and text helpers"
```

---

### Task 2: Data model and recipient bank details via PATCH

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/20261203120000_add_direct_debit/migration.sql`
- Modify: `backend/src/services/requestParsing.ts`, `backend/src/routes/invoiceRecipient.ts`,
  `backend/src/routes/e2eReset.ts`, `backend/src/__tests__/integration/helpers.ts`,
  `backend/src/routes/invoiceDraft.ts:109-116` (draft GET returns the new recipient fields)
- Test: `backend/src/__tests__/integration/invoiceRecipient.test.ts` (create)

**Interfaces:**
- Consumes: Task 1 `normalizeBankDetails`, `validateBankDetails`, `BankDetails`.
- Produces:
  - Schema exactly as in the spec "Data model" section (recipient: five nullable `String` columns,
    `mandateSignatureDate String?`; `Invoice.directDebitExportId Int?` with
    `onDelete: SetNull`, `Invoice.directDebitAmountCents Int?`; model `DirectDebitExport`).
  - `parseBankDetails(raw: unknown): BankDetails` (internal, throws `BodyError(INVALID_BODY)` for
    a non-object or non-string field; missing fields → `''`).
  - `parseRecipientPatch(raw: unknown, today: string): Parsed<RecipientPatch>` where
    `RecipientPatch` = the existing optional `name/street/city/email/salutation` plus optional
    `bankDetails: BankDetails` (already normalized and validated with `complete=false`;
    validation errors are returned as `{ error }`).
  - `bankDetailsToColumns(d: BankDetails)` in `backend/src/services/invoiceCreation.ts` —
    maps `''` → `null` for the five columns.

- [ ] **Step 1: Write the migration** with `npx prisma migrate dev --create-only --name add_direct_debit`
  (from `backend/`), rename the folder to `20261203120000_add_direct_debit`, check the SQL only
  adds columns / creates `DirectDebitExport` (SQLite may recreate `Invoice` for the foreign key;
  that is fine as long as all data is copied — read the generated SQL).

- [ ] **Step 2: Write the failing integration tests**

```ts
it('stores normalized bank details', async () => {
  // PATCH /api/invoice-recipient/:id with bankDetails { accountHolder: ' Anna Müller ',
  //   iban: 'de89 3704 0044 0532 0130 00', bic: '', mandateReference: 'MV-UL-007',
  //   mandateSignatureDate: '2024-03-01' }
  // → 200, body.iban === 'DE89370400440532013000', body.bic === null, body.accountHolder === 'Anna Müller'
});
it('accepts incomplete bank details', /* only iban set → 200, mandateReference null */);
it('clears bank details', /* all '' → 200, all five null */);
it('rejects a wrong IBAN checksum', /* → 400 { error: 'IBAN is invalid' }, nothing stored */);
it('keeps bank details when the patch has none', /* PATCH { city } → bank columns unchanged */);
```

- [ ] **Step 3: Run to verify they fail**

Run: `npm run test:integration --workspace=backend -- invoiceRecipient`
Expected: FAIL.

- [ ] **Step 4: Implement** schema, `parseRecipientPatch` (reuse `parseMasterDataPatch` for the
  text fields), the PATCH route, `bankDetailsToColumns`, and add
  `directDebitExport.deleteMany()` after `invoice.deleteMany()` in `e2eReset.ts` and
  `helpers.ts`.

- [ ] **Step 5: Run to verify they pass**, then full verification, then commit

```bash
git commit -m "feat: store bank details on invoice recipients"
```

---

### Task 3: Bank details on invoice create, revision, draft and activation

**Files:**
- Modify: `backend/src/services/requestParsing.ts` (`parseInvoiceCreateBody`,
  `parseInvoiceRevisionBody`, `parseDraftBody`), `backend/src/services/invoiceCreation.ts`
  (`saveRecipient`), `backend/src/routes/invoice.ts` (POST `/`, POST `/:id/revision`),
  `backend/src/routes/invoiceDraft.ts` (POST, PUT, activate)
- Test: `backend/src/__tests__/integration/invoice.test.ts`,
  `backend/src/__tests__/integration/invoiceDraft.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 2 `bankDetailsToColumns`, `parseBankDetails`.
- Produces: the three bodies accept an optional top-level `bankDetails: BankDetails`
  (sibling of `inputs`). Parsed bodies carry `bankDetails?: BankDetails` (normalized).
  `saveRecipient(tx, selection, inputs, bankDetails?: BankDetails)` writes the bank columns when
  given (update and create).

Rules:
- Format errors (`complete=false`) → 400 with the shared message, for all three endpoints.
- Invoice create/revision with `inputs.directDebit === true`: `bankDetails` must be present and
  pass `validateBankDetails(…, true, today)`; missing → 400
  `'Bank details are required for direct debit'`.
- `bankDetails` given while `directDebit` is false: validated for format and stored (the form only
  sends it when the toggle is on, but storing is harmless).
- Revision route writes the bank columns in the same `invoiceRecipient.update`.
- Activate: if the draft has `directDebit`, read the recipient and require
  `bankDetailsComplete(recipient)`, else 400 `'Bank details are required for direct debit'`.

- [ ] **Step 1: Write the failing tests**

```ts
// invoice.test.ts
it('requires bank details for a direct debit invoice', /* POST without bankDetails → 400 'Bank details are required for direct debit' */);
it('requires complete bank details', /* mandateReference '' → 400 'Mandate reference is required' */);
it('stores bank details on the recipient when creating', /* → recipient.iban normalized */);
it('updates bank details in place on a revision', /* new iban → same recipient id, new iban */);
it('creates bank-transfer invoices without bank details', /* directDebit false, no bankDetails → 201 */);
// invoiceDraft.test.ts
it('saves a draft with incomplete bank details', /* only iban → 201, recipient.iban set */);
it('rejects a draft with an invalid IBAN', /* → 400 'IBAN is invalid' */);
it('refuses to activate a direct debit draft without complete bank details', /* → 400 */);
it('activates a direct debit draft once the recipient has complete bank details', /* → 201 */);
```

- [ ] **Step 2: Run to verify they fail** (`npm run test:integration --workspace=backend -- invoice`)
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run to verify they pass**, full verification, commit

```bash
git commit -m "feat: require bank details for direct debit invoices"
```

---

### Task 4: Creditor settings and the pain.008 builder

**Files:**
- Modify: `backend/src/routes/settings.ts`, `backend/src/services/requestParsing.ts`
- Create: `backend/src/services/sepaDirectDebit.ts`,
  `backend/src/__tests__/fixtures/pain.008.001.08.xsd`
- Test: `backend/src/__tests__/unit/sepaDirectDebit.test.ts`,
  `backend/src/__tests__/integration/settings.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `GET /api/settings/direct-debit` → `DirectDebitCreditor` (all `''` when nothing stored or
    unreadable); `PUT` same shape → 400 with `validateCreditor` message, else stores normalized
    (IBAN/creditor ID via `normalizeIban`, BIC upper case) and returns it.
  - `parseCreditor(raw: unknown): Parsed<DirectDebitCreditor>` in `requestParsing.ts`.
  - `readCreditor(prisma): Promise<DirectDebitCreditor>` exported from `routes/settings.ts`'s
    helper or a small `services/directDebitSettings.ts` (implementer's choice; Task 5 imports it).
  - In `sepaDirectDebit.ts`:
    ```ts
    export interface DirectDebitLine {
      invoiceNumber: string; title: string; amountCents: number;
      accountHolder: string; iban: string; bic: string | null;
      mandateReference: string; mandateSignatureDate: string; // YYYY-MM-DD
    }
    export function buildDirectDebitXml(input: {
      messageId: string; createdAt: Date; collectionDate: string; // YYYY-MM-DD
      creditor: DirectDebitCreditor; lines: DirectDebitLine[];
    }): string
    export function directDebitMessageId(exportId: number, createdAt: Date): string
    ```

- [ ] **Step 1: Add the test tooling**

Run: `npm install -D xmllint-wasm --workspace=backend`. Download the official
`pain.008.001.08.xsd` from the ISO 20022 message catalogue (iso20022.org, "Payments Initiation"
archive) into `backend/src/__tests__/fixtures/` and commit it.

- [ ] **Step 2: Write the failing tests**

```ts
// sepaDirectDebit.test.ts — CREDITOR = { name: 'Musikverein Beispiel e.V.', iban: 'DE89370400440532013000',
//   bic: '', creditorId: 'DE98ZZZ09999999999' }, two lines, collectionDate '2026-12-07'
it('produces a file valid against pain.008.001.08.xsd', async () => {
  const { valid, errors } = await validateXML({ xml: [{ fileName: 'dd.xml', contents: xml }], schema: [xsd] });
  expect(errors).toEqual([]); expect(valid).toBe(true);
});
it('stays valid with umlauts, ß, &, accents and emoji in names and titles', /* same check */);
it('books each debit separately as recurring core debits', () => {
  expect(xml).toContain('<BtchBookg>false</BtchBookg>');
  expect(xml).toContain('<SeqTp>RCUR</SeqTp>');
  expect(xml).toContain('<LclInstrm><Cd>CORE</Cd></LclInstrm>');
  expect(xml).toContain('<ReqdColltnDt>2026-12-07</ReqdColltnDt>');
});
it('writes amounts in euros and the control sum', /* 31200 + 20850 → '<InstdAmt Ccy="EUR">312.00</InstdAmt>', '<CtrlSum>520.50</CtrlSum>' */);
it('uses the invoice number as reference and in the purpose', () => {
  expect(xml).toContain('<EndToEndId>12/2026</EndToEndId>');
  expect(xml).toContain('<Ustrd>RE 12 / 2026 Raummiete Dezember</Ustrd>');
});
it('sends no postal address', () => expect(xml).not.toContain('<PstlAdr>'));
it('builds the message id', () =>
  expect(directDebitMessageId(7, new Date(2026, 11, 3, 9, 5, 1))).toBe('MVD-DD-7-20261203090501'));
// settings.test.ts
it('returns empty creditor settings by default', /* GET → all '' */);
it('stores normalized creditor settings', /* PUT iban with spaces → stored without */);
it('rejects an invalid creditor id', /* → 400 'Creditor ID is invalid' */);
```

- [ ] **Step 3: Run to verify they fail**
- [ ] **Step 4: Implement** with `new SEPA.Document('pain.008.001.08')`, one payment info
  (`localInstrumentation = 'CORE'`, `sequenceType = 'RCUR'`, `batchBooking = false`), BIC only
  when set, amounts `amountCents / 100`, names via `toSepaText(…, 70)`, purpose via
  `toSepaText(\`RE ${number} ${title}\`, 140)`, end-to-end id `number.replace(/\s+/g, '')`.
  Dates from `YYYY-MM-DD` as local-midnight `Date` so the library prints the same day.
- [ ] **Step 5: Run to verify they pass**, full verification, commit

```bash
git commit -m "feat: build SEPA direct debit files and store creditor settings"
```

---

### Task 5: Direct debit API

**Files:**
- Create: `backend/src/routes/directDebit.ts`, `backend/src/services/directDebit.ts`
- Modify: `backend/src/routes/index.ts` (mount at `/direct-debit`),
  `backend/src/routes/invoice.ts` (`GET /:id` adds `directDebitExport`),
  `backend/src/services/requestParsing.ts`, `shared/src/index.ts`
- Test: `backend/src/__tests__/integration/directDebit.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4 (`buildDirectDebitXml`, `directDebitMessageId`, `readCreditor`,
  `bankDetailsComplete`).
- Produces (types in `shared/src/index.ts`):
  ```ts
  export interface DirectDebitOpenItem {
    invoiceId: number; invoiceNumber: string; title: string; invoiceDate: string;
    amountCents: number; recipient: InvoiceRecipientDto; bankDetailsComplete: boolean;
  }
  export interface DirectDebitExportDto {
    id: number; messageId: string; collectionDate: string; createdAt: string; totalCents: number;
    invoices: { invoiceId: number; invoiceNumber: string; recipientName: string; amountCents: number; paid: boolean }[];
  }
  export interface InvoiceDirectDebitExport { id: number; collectionDate: string; createdAt: string; amountCents: number }
  // InvoiceDto gains: directDebitExport: InvoiceDirectDebitExport | null
  ```
- Endpoints:
  - `GET /api/direct-debit/open` → `DirectDebitOpenItem[]`, ordered by invoice number. Filter:
    `status 'AKTIV'`, `paid false`, `directDebitExportId null`, active revision `directDebit`.
    Amount = gross of the active revision (`calculateGross`).
  - `POST /api/direct-debit/export` body `{ invoiceIds: number[], collectionDate: string }`:
    400 `INVALID_BODY` for shape; 400 `'Select at least one invoice'`; 400
    `'Direct debit settings are incomplete'` (`validateCreditor` fails); 400
    `'Collection date must be after today'`; inside one transaction re-read the invoices and
    409 `'Invoice <number> is no longer open'` if any fails the open filter; 400
    `'Bank details of <recipient name> are incomplete'`; then create the export (message id from
    the new id and `createdAt`), set `directDebitExportId` and `directDebitAmountCents`, build the
    XML. Response 200, `Content-Type: application/xml; charset=utf-8`,
    `Content-Disposition: attachment; filename="sepa-lastschrift-<collectionDate>.xml"`.
    The XML is built before the transaction commits; a build error rolls it back.
  - `GET /api/direct-debit/exports` → `DirectDebitExportDto[]`, newest first.
  - `DELETE /api/direct-debit/exports/:id` → 204; 404 unknown; 409
    `'Exports with paid invoices cannot be undone'`. Clears `directDebitAmountCents` on its
    invoices, then deletes the export.
  - `DELETE /api/direct-debit/invoice/:invoiceId` → 204; 404 when the invoice is unknown or in no
    export. Clears both columns on that invoice; deletes the export if it has no invoices left.

- [ ] **Step 1: Write the failing tests** (seed helper creates recipient with complete bank
  details, invoice + active revision with `directDebit: true`, creditor setting)

```ts
it('lists active unpaid direct debit invoices of any age', /* invoice from 2025 included */);
it('leaves out paid, cancelled, bank transfer and exported invoices');
it('marks invoices without complete bank details', /* bankDetailsComplete false */);
it('exports the selected invoices', async () => {
  // collectionDate = defaultCollectionDate(today) → 200, filename 'sepa-lastschrift-<collectionDate>.xml',
  //   body contains '<NbOfTxs>2</NbOfTxs>', invoices have directDebitExportId and directDebitAmountCents,
  //   paid stays false, GET /open no longer lists them
});
it('refuses an invoice that is already exported', /* second identical POST → 409, still one export */);
it('refuses a collection date of today', /* → 400 'Collection date must be after today' */);
it('refuses to export without creditor settings', /* → 400 'Direct debit settings are incomplete' */);
it('refuses invoices with incomplete bank details', /* → 400, no export created */);
it('undoes an export', /* DELETE → 204, invoices open again, amount cleared */);
it('refuses to undo an export with a paid invoice', /* PATCH paid → DELETE → 409 */);
it('removes a single invoice from its export', /* other invoice stays exported */);
it('deletes an export left without invoices', /* remove last → GET /exports [] */);
it('keeps an exported invoice exported after cancel, revision without direct debit, or new amount',
   /* still not in /open; GET /api/invoice/:id directDebitExport.amountCents === old amount */);
it('does not touch past exports when the recipient clears the IBAN',
   /* PATCH recipient iban '' → export unchanged; new invoice for that recipient bankDetailsComplete false */);
it('lets the booking import match a collected debit confidently', async () => {
  // POST /api/invoice-payment/match with a booking { purpose: 'RE 12 / 2026 Raummiete Dezember',
  //   payer: 'Anna Mueller', amountCents: <gross> } → level 'CONFIDENT'
});
```

- [ ] **Step 2: Run to verify they fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run to verify they pass**, full verification, commit

```bash
git commit -m "feat: export open direct debits as one SEPA file"
```

---

### Task 6: Recipient edit dialog in Invoice Settings

**Files:**
- Create: `frontend/src/components/RecipientEditDialog.vue`,
  `frontend/src/components/BankDetailsFields.vue`
- Modify: `frontend/src/views/InvoiceSettingsView.vue` (Recipients tab),
  `frontend/src/utils/recipientForm.ts`
- Test: `frontend/src/__tests__/RecipientEditDialog.test.ts`,
  `frontend/src/__tests__/InvoiceSettingsView.test.ts`

**Interfaces:**
- Consumes: Task 1 (`BankDetails`, validators), Task 2 (PATCH with `bankDetails`).
- Produces:
  - `BankDetailsFields.vue`: `v-model: BankDetails`, prop `fallbackHolder: string` (fills
    `accountHolder` with it when empty and the user types into IBAN or mandate reference), shows
    the shared validation message per field on blur. Used again in Task 7.
  - `RecipientEditDialog.vue`: props `visible: boolean`, `recipient: InvoiceRecipientDto | null`;
    emits `update:visible`, `saved(recipient: InvoiceRecipientDto)`. Sends
    `PATCH /api/invoice-recipient/:id` with `name, street, city, email, salutation, bankDetails`
    via `requestJson`; on error shows the message inside the dialog and stays open. Closing with
    changes asks via `useConfirmAction` ("Discard changes?").
  - `recipientForm.ts`: `bankDetailsOf(dto: InvoiceRecipientDto): BankDetails` (`null` → `''`).

- [ ] **Step 1: Write the failing tests**

```ts
// RecipientEditDialog.test.ts
it('prefills all fields including bank details');
it('saves via PATCH with bank details and emits saved');
it('shows the server error and stays open', /* 400 { error: 'IBAN is invalid' } */);
it('asks before discarding changes');
it('fills the account holder from the name when bank details are started');
// InvoiceSettingsView.test.ts (update existing recipient tests)
it('opens the edit dialog from a row click and the edit button');
it('shows a direct debit check for recipients with complete bank details');
it('no longer offers inline row editing', /* no row editor buttons; no Street/Salutation columns */);
```

- [ ] **Step 2: Run to verify they fail** (`npm run test:unit --workspace=frontend -- Recipient InvoiceSettings`)
- [ ] **Step 3: Implement** (drop `edit-mode="row"`, the editors and the row-editor column; row
  click via existing `utils/tableRowClick.ts`; replace the row in the list with the emitted
  recipient)
- [ ] **Step 4: Run to verify they pass**, full verification, commit

```bash
git commit -m "feat: edit invoice recipients in a dialog with bank details"
```

---

### Task 7: Bank details on the invoice form

**Files:**
- Modify: `frontend/src/views/InvoiceFormView.vue`
- Test: `frontend/src/__tests__/InvoiceFormView.test.ts`

**Interfaces:**
- Consumes: Task 6 `BankDetailsFields`, `bankDetailsOf`; Task 3 request shape.
- Produces: form state `bankDetails: BankDetails`, filled by `fillRecipientFields` and reset by
  `startNewRecipient`; included in the dirty snapshot; sent as top-level `bankDetails` in create,
  revision and draft requests **only when `inputs.directDebit` is true**.

- [ ] **Step 1: Write the failing tests**

```ts
it('shows bank details only when direct debit is on');
it('prefills bank details from the selected recipient');
it('sends bank details with the invoice when direct debit is on');
it('does not send bank details for bank transfer');
it('sends bank details with a revision and a draft');
it('shows the server message for incomplete bank details', /* 400 'Mandate reference is required' */);
```

- [ ] **Step 2: Run to verify they fail**
- [ ] **Step 3: Implement** (section directly below the Payment Method toggle)
- [ ] **Step 4: Run to verify they pass**, full verification, commit

```bash
git commit -m "feat: enter bank details on direct debit invoices"
```

---

### Task 8: Direct debit page, settings section and invoice detail note

**Files:**
- Create: `frontend/src/views/DirectDebitView.vue`, `frontend/src/utils/download.ts`
- Modify: `frontend/src/router/index.ts` (`/invoice/direct-debit`, name `invoice-direct-debit`,
  registered before `/invoice/:id`), `frontend/src/views/InvoiceView.vue` (header button
  "Direct debits", `data-testid="direct-debits"`, next to "Import bank bookings"),
  `frontend/src/views/InvoiceSettingsView.vue` (section "Direct debit" with club name, club IBAN,
  BIC, creditor ID → `GET/PUT /api/settings/direct-debit`),
  `frontend/src/views/InvoiceDetailView.vue`, `frontend/src/composables/useBatchDownload.ts`
  (use `utils/download.ts`)
- Test: `frontend/src/__tests__/DirectDebitView.test.ts`, `InvoiceDetailView.test.ts`,
  `InvoiceSettingsView.test.ts`, `InvoiceView.test.ts`, `router.test.ts`

**Interfaces:**
- Consumes: Task 5 endpoints and types, Task 6 `RecipientEditDialog`, Task 1
  `defaultCollectionDate`, `validateCreditor`.
- Produces: `utils/download.ts` with `saveBlob(blob: Blob, fileName: string): void` and
  `fileNameFrom(disposition: string | null, fallback: string): string` (moved from
  `useBatchDownload.ts`).

Page behaviour (copy from the spec "Direct debit page"):
- Loads `/open`, `/exports` and `/api/settings/direct-debit`. Creditor incomplete → message
  "Set up the club's direct debit details first." with a link to `/invoice/settings`; download
  disabled.
- Open table: checkbox, number, recipient, title, amount; incomplete rows disabled with
  "Bank details missing" button opening `RecipientEditDialog`; after `saved`, reload `/open`.
  All selectable rows preselected. Footer "`n` selected · `sum`".
- DatePicker for the collection date, default `defaultCollectionDate(today)`, min tomorrow.
- "Download SEPA file" → POST, save blob, success toast, reload both lists. 409 → error toast with
  the server message and reload.
- Exported panel: one row per export (created date, collection date, count, total), expandable
  invoices, "Undo" with confirm; disabled with tooltip "Contains paid invoices" when any invoice
  is paid.
- Invoice detail: when `directDebitExport` is set, a note "In SEPA file of <createdAt>
  (collection <collectionDate>)" plus "Amount in the file: <amount>" when it differs from the
  active revision's gross, and a "Remove from SEPA file" button with confirm →
  `DELETE /api/direct-debit/invoice/:id`, then reload.

- [ ] **Step 1: Write the failing tests**

```ts
// DirectDebitView.test.ts
it('preselects all invoices with complete bank details and shows the total');
it('disables invoices without bank details and opens the recipient dialog');
it('defaults the collection date', /* fake today 2026-12-03 → 07.12.2026 */);
it('downloads the file and reloads the lists');
it('reloads and reports when an invoice is no longer open', /* 409 */);
it('blocks the download until the club details are set');
it('undoes an export after confirming');
it('disables undo for exports with paid invoices');
// InvoiceDetailView.test.ts
it('shows the SEPA file note and the amount in the file when it differs');
it('removes the invoice from its SEPA file after confirming');
// InvoiceSettingsView.test.ts
it('loads and saves the direct debit settings', /* PUT body, error message on 400 */);
// InvoiceView.test.ts / router.test.ts
it('navigates to the direct debit page');
```

- [ ] **Step 2: Run to verify they fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run to verify they pass**, full verification, commit

```bash
git commit -m "feat: direct debit page with SEPA download and undo"
```

---

### Task 9: End-to-end test and docs

**Files:**
- Create: `e2e/tests/direct-debit.spec.ts`
- Modify: `AGENTS.md` (one line under "Modifying Invoice/Receipt Logic": exporting a direct
  debit never marks paid; an invoice is in at most one export), `docs/RECIPIENT_MANAGEMENT.md`
  (bank details live on the recipient, edited in place from the invoice form and the dialog)

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the spec**: reset; upload template (existing helpers); save creditor
  settings; create an invoice with direct debit and bank details; open "Direct debits"; check the
  invoice is preselected; download; check it moved to "Exported"; undo; check it is open again.
  Assert the download request returns 200 with `application/xml` (via `browser.call` + fetch, as
  other specs check downloads) rather than reading the file from disk.

- [ ] **Step 2: Run it against throwaway servers** (never `npm test`): backend in Docker
  (`Dockerfile.dev`) on scratch ports with its own data dir and `E2E_RESET_ENABLED=true`,
  frontend on a scratch port, then
  `E2E_BACKEND_URL=… E2E_FRONTEND_URL=… npx wdio run e2e/wdio.conf.ts --spec e2e/tests/direct-debit.spec.ts`.
  Stop only what you started (by recorded PID/container name).
  Expected: spec passes.

- [ ] **Step 3: Full verification and commit**

Run: `npm run lint && npm run test:unit && npm run test:integration` — all green.

```bash
git commit -m "test: cover the SEPA direct debit export end to end"
```
