# Email Service

How invoices are sent by email. Code: `backend/src/services/emailService.ts`, routes in
`backend/src/routes/invoice.ts` and `backend/src/routes/emailSettings.ts`, UI in
`frontend/src/views/InvoiceDetailView.vue` and `InvoiceSettingsView.vue`.

## Configuration

All settings live in the database (`SystemSetting` rows) and are read on every send. There are no
SMTP environment variables. The SMTP fields are edited on _Administration_ (`GET/PUT
/api/admin/smtp`, `admin` area); subject, body and test address on _Invoice settings → Email_
(`GET/PUT /api/email-settings`, `invoice` area).

| Key                | Meaning                                                             |
| ------------------ | ------------------------------------------------------------------- |
| `smtpHost`         | SMTP server; required                                               |
| `smtpPort`         | Port, default `587`                                                 |
| `smtpUser`         | Login; required. Also used as the `From` address                    |
| `smtpPassword`     | Password; required                                                  |
| `smtpSecure`       | `"true"` for implicit TLS (port 465); otherwise STARTTLS if offered |
| `emailSubject`     | Subject template, default `Ihre Rechnung {number}`                  |
| `emailBody`        | Plain-text body template                                            |
| `emailTestAddress` | Address for test sends; also BCC'd on every real send (see below)   |

Templates support `{salutation}`, `{name}`, `{number}`, `{title}` and `{email}`. Mails are plain
text with the revision PDF attached as `<number>.pdf`.

## Text per invoice

The templates are only the starting point. When a draft is first saved or an invoice is created,
subject and text are built from them (`services/invoiceEmailText.ts`) and stored on the draft or
invoice (`emailSubject`, `emailBody`); every placeholder is filled in except `{number}`. From then
on only the user changes the text: in the form of a saved draft, or in the "Email" card on the
invoice page (`PATCH /api/invoice/:id/email-text`). "Reset from template" builds it anew
(`POST /api/email-settings/invoice-text`). Saving a draft again or creating a new revision keeps
the text; activating a draft copies it to the invoice.

Sending uses the stored text and fills in `{number}` — nothing else. Invoices from before this
existed have no stored text; they are sent with what the templates give at that moment.

## Two sends per revision

| Endpoint                                                 | Goes to             | Changes `emailStatus`                    |
| -------------------------------------------------------- | ------------------- | ---------------------------------------- |
| `POST /api/invoice/revision/:revisionId/send-email`      | the invoice address | yes: `SENT` or `FAILED` (+ `emailError`) |
| `POST /api/invoice/revision/:revisionId/send-test-email` | `emailTestAddress`  | **never**                                |

Both call `sendInvoiceEmail(prisma, revisionId, { forceTestAddress })`. A test send prepends
`[TEST SEND — Original recipient: …]` to the body.

**Critical rule:** a test send must never change the revision's email status — neither on
success nor on failure. Tests: `__tests__/unit/emailService.test.ts`.

## Guards

Both endpoints refuse (400) unless:

- the revision is the latest of its invoice;
- the PDF is finished (`pdfStatus` `OK` with a file);
- the invoice is not cancelled (`STORNIERT`);
- SMTP host, user and password are set (test sends also need a test address).

A real send additionally needs exactly one valid recipient address: an empty address gives
"This invoice has no email address", a list such as `a@x.de, b@y.de` (which nodemailer would
send to both) gives "The recipient email address is not valid". A second send of the same
revision while one is running answers 409.

## Development override and BCC

- With `NODE_ENV` other than `production` and a test address set, a **real** send is redirected
  to the test address with a `[DEV OVERRIDE — …]` note, but the revision is still marked `SENT`.
  This only matters for the local docker-compose stack; the production image sets
  `NODE_ENV=production`. The settings page shows the current mode.
- When a test address is configured, every real send also BCCs it (a copy for the club).

## Settings test

`POST /api/email-settings/test` sends a fixed test mail to `emailTestAddress` using the **saved**
settings. The settings page disables the button while there are unsaved edits.

## Frontend

On the invoice detail page the latest active revision with a finished PDF shows _Send Test
Email_ and, until it was sent, _Send via Email_. The latter asks for confirmation naming the
invoice and the address, and is disabled when the invoice has no address. The status tag shows
`SENT`/`FAILED`, with the error text for failures. While the email card has unsaved edits, both
send buttons are disabled.
