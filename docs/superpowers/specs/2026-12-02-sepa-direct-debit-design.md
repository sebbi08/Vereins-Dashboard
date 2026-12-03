# SEPA Direct Debit Export — Design

## Goal

Invoices with "Direct Debit" switched on are collected from the recipient's account. Today the user
types every debit by hand into VR Banking. Instead, the app writes one SEPA direct debit file
(pain.008 XML) for all open direct-debit invoices; the user uploads it in VR-OnlineBanking
("Aufträge → Dateiverarbeitung → SEPA-Datei hochladen") and releases it with one TAN.

Volume: 2–5 direct-debit invoices a month, all to instructors (room rent).

## Decisions (agreed 2026-12-02)

- **One file for all open debits** (not one file per invoice): fewer uploads and TANs.
- **The app remembers which invoices were in a file**, so no invoice is collected twice. The mark
  can be undone for the whole file (the bank rejected it, the user never uploaded it) or for a
  single invoice (its debit failed or came back).
- **Bank details are stored once per recipient** and prefilled on the next invoice.
- **Club details are stored once in the settings.**
- **"In a file" is not "paid".** Paid stays a separate flag; the existing bank booking import marks
  the invoice paid once the collected amount shows up on the club account (it finds the invoice
  number in the purpose text).
- **Recipient editing gets a dialog (agreed 2026-12-03).** Editing recipients inline in the
  settings table is cumbersome; it is replaced by an edit dialog that also holds the bank details.
  The recipients stay on the Invoice Settings page.
- **Library: [`sepa`](https://github.com/kewisch/sepa.js) from npm** (MPL-2.0, ships TypeScript
  types, works in node and the browser). Chosen over a hand-written XML builder because it will be
  reused for other SEPA files later (e.g. transfers, pain.001).
- **Format: pain.008.001.08**, SEPA Core. German banks stopped supporting pain.008.001.02 in
  November 2026.
- **Existing invoices (agreed 2026-12-03): no cutoff.** Every active, unpaid direct-debit invoice
  that is not in an export appears under Open, however old. Before the first export the user marks
  the invoices already collected by hand as paid.

## Approaches considered

| Approach | Trade-off | Outcome |
| --- | --- | --- |
| Own XML builder (~100 lines), tested against the official XSD | No dependency; we maintain the format ourselves | Not chosen |
| `sepa` npm library | Maintained, supports pain.008.001.08 and pain.001.001.09; one more dependency | **Chosen** (user: needed for other topics later) |
| Build the file in the browser | Data and the "in a file" mark live in the backend anyway | Ruled out |

## Non-goals

- Uploading the file to the bank automatically (EBICS/FinTS). The user downloads and uploads it.
- Mandate management (creating mandate references, mandate PDFs, tracking mandate validity).
  The user already has a mandate reference and signature date per instructor.
- Pre-notification handling beyond the existing invoice text ("Der Betrag wird in den nächsten
  Tagen mit dem Vermerk … eingezogen").
- Returned debits (Rücklastschriften). The user handles those by hand (e.g. unmarks paid).
- Editing bank details on the instructor form. They are edited on the invoice form and in the
  recipient dialog.
- A separate recipients page or menu entry. The recipients stay in Invoice Settings.
- B2B direct debits, other currencies, several club accounts.

## Anti-goals

- An invoice is collected twice (appears in two files without the user undoing the first).
- The file is rejected by the bank for a reason the app could have checked (invalid IBAN or
  creditor ID, characters outside the SEPA character set, text too long).
- Exporting marks anything as paid.

## Data model

Migrations must be safe for the existing production database (all new columns nullable).

```prisma
model InvoiceRecipient {
  // …existing fields…
  accountHolder        String?   // defaults to the recipient name in the form
  iban                 String?   // stored normalized: upper case, no spaces
  bic                  String?   // optional
  mandateReference     String?
  mandateSignatureDate String?    // "YYYY-MM-DD", like DonationReceiptRevision.exemptionDate
}

model Invoice {
  // …existing fields…
  directDebitExportId Int?
  directDebitExport   DirectDebitExport? @relation(fields: [directDebitExportId], references: [id], onDelete: SetNull)
  directDebitAmountCents Int? // amount written to the file; cleared together with the export
}

/// One downloaded SEPA direct debit file. Deleting it ("undo") releases its invoices.
model DirectDebitExport {
  id             Int       @id @default(autoincrement())
  messageId      String    @unique  // GrpHdr/MsgId of the file
  collectionDate DateTime            // requested collection date (day only)
  createdAt      DateTime  @default(now())
  invoices       Invoice[]
}
```

The generated XML is not stored. The file cannot be downloaded again; undo the export and create a
new one instead (new message id, so the bank does not see a duplicate).

Club details: one `SystemSetting` row, key `directDebitCreditor`, value JSON:

```json
{ "name": "…", "iban": "DE…", "bic": "", "creditorId": "DE98ZZZ09999999999" }
```

## Validation

- IBAN and creditor ID use `SEPA.validateIBAN` / `SEPA.validateCreditorID` from the library,
  wrapped in `shared/` so the form and the backend check the same way. IBAN input may contain
  spaces and lower case; it is normalized before validation and storage.
- BIC optional; if given, 8 or 11 characters, letters/digits.
- Mandate reference: 1–35 characters from the SEPA set (`A–Z a–z 0–9 + ? / - : ( ) . , '` and
  space).
- Mandate signature date: a valid date, not in the future.
- Texts in the file (names, purpose) are converted to the SEPA character set: German umlauts and ß
  are transliterated (ä→ae, ß→ss …), other characters outside the set are replaced by a space or
  dropped. Names are cut to 70 characters, the purpose to 140.

## Invoice form

When "Direct Debit" is on, a "Bank details" section appears below the payment method toggle:
account holder (prefilled with the recipient name), IBAN, BIC (optional), mandate reference,
mandate signature date. Values are prefilled from the selected recipient.

- Saving an invoice (new or revision) with direct debit on requires complete, valid bank details
  and writes them to the recipient in place, like name and address today.
- Saving a draft stores whatever bank details are entered on the recipient, also incomplete ones,
  but rejects invalid values (e.g. a wrong IBAN checksum). Completeness is checked when the draft
  is activated.
- Bank details are not part of `InvoiceInputs` / the revision: the file always uses the
  recipient's current details. They travel in the request next to the recipient selection
  (e.g. `bankDetails: { accountHolder, iban, bic, mandateReference, mandateSignatureDate }`) and
  are parsed in `services/requestParsing.ts`.
- The invoice PDF is unchanged (no IBAN on the invoice).

## Recipient dialog

The Recipients tab in Invoice Settings keeps its table, search and delete button, but loses row
editing (`edit-mode="row"` and the row editor column go away).

```
Name          City        Email            Direct debit
Müller, Anna  Musterstadt anna@…           ✓              [✎] [🗑]
Weber, Tom    Musterstadt –                –              [✎] [🗑]

┌ Edit recipient ─────────────────────────────────────┐
│ Address      Salutation [Frau     ]                 │
│              Name       [Müller, Anna            ]  │
│              Street     [Hauptstr. 1             ]  │
│              City       [12345 Musterstadt       ]  │
│ Email        Email      [anna@…                  ]  │
│ Direct debit Account holder [Anna Müller         ]  │
│              IBAN       [DE89 3704 0044 0532 0130 00] │
│              BIC        [                ] optional │
│              Mandate reference [MV-UL-007        ]  │
│              Mandate signed on [01.03.2024]         │
│                                  [Cancel] [Save]    │
└─────────────────────────────────────────────────────┘
```

- Clicking a row or its edit button opens the dialog. The table gets a "Direct debit" column
  (✓ when the bank details are complete) and drops the Street and Salutation columns to make
  room (they are in the dialog).
- The dialog is a component (`RecipientEditDialog.vue`) that the direct debit page reuses: the
  "Bank details missing" warning there opens it, and after saving the invoice becomes selectable
  without a new revision.
- Saving uses `PATCH /api/invoice-recipient/:id`, extended by the bank fields. Like a draft, the
  recipient may hold incomplete bank details (and fields can be cleared), but invalid values are
  rejected with the same messages as on the invoice form. Errors from the server are shown in the
  dialog; the dialog stays open.
- The dialog guards unsaved changes (closing with changes asks first), in the spirit of
  `useUnsavedChangesGuard`.
- Account holder is prefilled with the name only when it is empty and the user starts entering
  bank details.

## Settings

Invoice Settings page gets a "Direct debit" section: club name (account holder), club IBAN,
BIC (optional), creditor ID (Gläubiger-ID). Saved via `GET/PUT /api/settings/direct-debit`.
Until all required values are set, the direct debit page shows a hint linking to the settings and
cannot create a file.

## Direct debit page

Route `/invoice/direct-debit`, button "Direct debits" in the Invoices page header next to
"Import bank bookings".

```
Direct debits                                   Collection date: [05.12.2026]
 Open
 [x] R-2026-031  Müller   Raummiete Dezember   312,00 €
 [x] R-2026-032  Schmidt  Raummiete Dezember   208,00 €
 [ ] R-2026-033  Weber    Raummiete Dezember   156,00 €   ⚠ Bank details missing
                         2 selected · 520,00 €   [ Download SEPA file ]

 Exported ▸
  02.12.2026 · collection 05.12.2026 · 2 invoices · 520,00 €          [ Undo ]
```

- **Open** lists invoices that are active (`AKTIV`), have direct debit on in the active revision,
  are not paid, and are not in an export. Amount = gross of the active revision.
- Invoices whose recipient lacks complete bank details are listed with a warning and cannot be
  selected; the warning opens the recipient dialog (see above).
- All selectable invoices are preselected.
- **Collection date** defaults to the third calendar day from today, moved to the next Monday if
  it falls on a weekend; it must be after today. Bank holidays are not considered.
- **Download** creates the export in one transaction (re-checking that every invoice is still
  open), marks the invoices, and returns the XML as a download named
  `sepa-lastschrift-YYYY-MM-DD.xml` (collection date). If an invoice is no longer open the whole
  request fails with 409 and the list reloads.
- **Exported** lists past exports, newest first, with their invoices (expandable). **Undo**
  deletes the export after a confirm dialog; its invoices return to Open. Undo is refused (button
  disabled with a tooltip, 409 from the API) while any invoice of the export is marked paid: those
  were collected, and releasing the rest of the file is done per invoice.
- The invoice detail page shows "In SEPA file of 02.12.2026 (collection 05.12.2026)" when the
  invoice is in an export, with a **Remove from SEPA file** action (confirm dialog). It clears
  `directDebitExportId` and `directDebitAmountCents` on that invoice only, so it returns to Open
  (if still active, unpaid and direct debit). Use case: this one debit failed or was returned.
  An export left without invoices is deleted.

## The file

One document, one payment info block:

| Element | Value |
| --- | --- |
| `GrpHdr/MsgId` | `MVD-DD-<export id>-<yyyyMMddHHmmss>` |
| `GrpHdr/InitgPty/Nm` | club name |
| `PmtInf` | SEPA, `CORE`, sequence type `RCUR` for all transactions |
| `ReqdColltnDt` | collection date |
| Creditor | club name, IBAN, BIC if set, creditor ID |
| `BtchBookg` | `false` — each debit is booked separately on the club account, so the booking import can match each invoice by its number |
| `EndToEndId` | invoice number without spaces (`12/2026`): the space is not allowed in SEPA references |
| Amount | gross of the active revision (cents → euros, two decimals) |
| Debtor | account holder, IBAN, BIC if set; no postal address |
| Mandate | mandate reference, signature date |
| `RmtInf/Ustrd` | `RE <invoice number> <invoice title>`, e.g. `RE 12 / 2026 Raummiete Dezember`, transliterated, max 140 characters |

The `RE` keyword makes the booking import (`paymentMatching.ts`) rate the invoice number as a
STRONG signal; without it `12 / 2026` is only WEAK (it could be a period such as "Miete 03/2026"),
and a confident match would also need the payer name, which is the account holder and may differ
from the recipient. The number promised in the PDF ("mit dem Vermerk 12 / 2026") is still in it.

RCUR for every debit is allowed since the November 2016 SEPA rulebook change (FRST is optional).
No postal addresses are sent: they are optional for debits between EEA accounts, and the stored
city field is not structured (postcode/town).

## Edge cases

- **New revision after export:** the invoice stays in its export. If the gross amount changed,
  the detail page's export note says "Amount in the file: 312,00 €" (from `directDebitAmountCents`)
  so the user notices.
- **Cancelled after export:** stays in its export; the user stops the debit at the bank.
- **Direct debit switched off in a new revision after export:** stays in its export (same as above).
- **Recipient bank details changed after export:** no effect on the past file.

## Tests

- Unit: transliteration and length limits; IBAN/creditor-ID wrapper; collection date default;
  XML generation (element values, `BtchBookg=false`, `RCUR`, amounts as euros).
- XML generated in tests is validated against the official `pain.008.001.08.xsd` (checked into the
  test fixtures) — the library is not trusted blindly.
- Integration: open list filter rules (old unpaid invoices included, paid ones excluded); export
  marks invoices and is atomic; 409 when an invoice is no longer open; undo releases invoices; undo
  refused while an invoice of the export is paid; removing one invoice releases only that one and
  deletes an export left empty; a booking with purpose `RE <number> <title>` and the exact amount
  is matched CONFIDENT; settings GET/PUT validation; invoice save with direct
  debit requires complete bank details and updates the recipient in place; draft save accepts
  incomplete bank details.
- Frontend: recipient dialog opens from the table, saves via PATCH, shows server errors, guards
  unsaved changes; table shows the direct debit column. Bank details section shows/hides with the toggle and prefills from the recipient;
  direct debit page selection, totals, disabled rows, undo confirm.
- E2E: create a direct-debit invoice with bank details, export it, check it leaves the open list.

## Calls made in this design (not discussed with the user)

- Sequence type `RCUR` for every debit; `BtchBookg=false`; no postal addresses in the file.
- `RE` prefix in the purpose text.
- Transliteration of umlauts/ß and cutting texts to SEPA limits.
- Collection date default (third day, weekend → Monday), no bank holiday calendar.
- The XML is not stored; no re-download (undo and export again).
- Per-invoice "Remove from SEPA file"; whole-file undo blocked while an invoice of it is paid.
- Drafts and the recipient dialog may hold incomplete bank details; only an invoice with direct
  debit needs them complete.
- Recipient table drops Street and Salutation columns; the dialog is reused on the direct debit
  page.
- Invoices without complete bank details are shown but cannot be selected.

## Left to the builder

- Exact API shapes (`GET /api/direct-debit/open`, `POST /api/direct-debit/export`,
  `GET /api/direct-debit/exports`, `DELETE /api/direct-debit/exports/:id` or similar).
- Where the `sepa` dependency is declared (shared workspace vs. backend + frontend) and how the
  XSD validation runs in tests (e.g. `xmllint-wasm` as a dev dependency).
- UI details within PrimeVue conventions.
