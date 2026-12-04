import type {
  AreaKey,
  BankDetails,
  Booking,
  BookingColumns,
  BookingImportSettings,
  ConfirmedPayment,
  DirectDebitCreditor,
  EmailTextValues,
  InvoiceContent,
  InvoiceEmailText,
  InvoiceLineItem,
  ReceiptInputs,
} from 'shared';
import { isAreaKey } from '../../../shared/src/areas.js';
import {
  BOOKING_COLUMN_KEYS,
  BOOKING_DELIMITERS,
  BOOKING_ENCODINGS,
  MAX_BOOKINGS_PER_MATCH,
  MAX_COLUMN_NAME_LENGTH,
} from '../../../shared/src/invoicePayments.js';
import {
  MAX_EMAIL_BODY_LENGTH,
  MAX_EMAIL_SUBJECT_LENGTH,
} from '../../../shared/src/invoiceEmailText.js';
import {
  normalizeBankDetails,
  normalizeIban,
  validateBankDetails,
  validateCreditor,
} from '../../../shared/src/sepa.js';
import type { RecipientData, RecipientSelection } from './invoiceCreation.js';

/**
 * Request bodies are parsed into typed values before any business rule or database write sees
 * them. A body of the wrong shape gets one generic 400; business rules (required fields, amounts,
 * dates) keep their specific messages.
 */
export const INVALID_BODY = 'Invalid request body';

export type Parsed<T> = { value: T } | { error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class BodyError extends Error {}

function text(record: Record<string, unknown>, key: string, fallback?: string): string {
  const value = record[key];
  if (typeof value === 'string') return value;
  if (value === undefined && fallback !== undefined) return fallback;
  throw new BodyError(INVALID_BODY);
}

function optionalText(record: Record<string, unknown>, key: string): string | null | undefined {
  const value = record[key];
  if (value === undefined || value === null || typeof value === 'string') return value;
  throw new BodyError(INVALID_BODY);
}

function flag(record: Record<string, unknown>, key: string, fallback?: boolean): boolean {
  const value = record[key];
  if (typeof value === 'boolean') return value;
  if (value === undefined && fallback !== undefined) return fallback;
  throw new BodyError(INVALID_BODY);
}

function integer(record: Record<string, unknown>, key: string, fallback?: number): number {
  const value = record[key];
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (value === undefined && fallback !== undefined) return fallback;
  throw new BodyError(INVALID_BODY);
}

function attempt<T>(parse: () => T): Parsed<T> {
  try {
    return { value: parse() };
  } catch (err) {
    if (err instanceof BodyError) return { error: err.message };
    throw err;
  }
}

/**
 * A calendar day as UTC midnight. Accepts "YYYY-MM-DD" and ISO timestamps starting with it
 * (revisions send back the stored value); rejects impossible days such as 2026-02-30.
 */
export function parseCalendarDay(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  const valid =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return valid ? date : null;
}

function lineItems(
  record: Record<string, unknown>,
  fallback?: InvoiceLineItem[],
): InvoiceLineItem[] {
  const value = record.lineItems;
  if (value === undefined && fallback !== undefined) return fallback;
  if (!Array.isArray(value)) throw new BodyError(INVALID_BODY);
  return value.map((item: unknown) => {
    if (!isRecord(item)) throw new BodyError(INVALID_BODY);
    return { text: text(item, 'text'), priceInCents: integer(item, 'priceInCents') };
  });
}

/**
 * Invoice content. `complete` (invoices and revisions) requires every field to be present with
 * the right type; drafts may omit fields, which default to empty values.
 */
function invoiceContent(raw: unknown, complete: boolean): InvoiceContent {
  if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
  const d = complete ? undefined : '';
  return {
    salutation: text(raw, 'salutation', ''),
    name: text(raw, 'name'),
    street: text(raw, 'street', d),
    city: text(raw, 'city', d),
    title: text(raw, 'title', d),
    lineItems: lineItems(raw, complete ? undefined : []),
    vat: integer(raw, 'vat', complete ? undefined : 19),
    directDebit: flag(raw, 'directDebit', complete ? undefined : false),
    email: text(raw, 'email', ''),
    emailSalutation: text(raw, 'emailSalutation', ''),
  };
}

function recipientSelection(body: Record<string, unknown>): RecipientSelection {
  const selection: RecipientSelection = {};
  if (body.recipientId !== undefined && body.recipientId !== null) {
    selection.recipientId = integer(body, 'recipientId');
  }
  const data = body.recipientData;
  if (data !== undefined && data !== null) {
    if (!isRecord(data)) throw new BodyError(INVALID_BODY);
    const recipientData: RecipientData = {
      name: text(data, 'name'),
      street: text(data, 'street', ''),
      city: text(data, 'city', ''),
    };
    const email = optionalText(data, 'email');
    const salutation = optionalText(data, 'salutation');
    if (email) recipientData.email = email;
    if (salutation) recipientData.salutation = salutation;
    selection.recipientData = recipientData;
  }
  return selection;
}

/** The invoice date of a body: missing or empty means today. */
function invoiceDate(inputs: Record<string, unknown>, today: Date): Date {
  const raw = inputs.invoiceDate;
  const date = raw === undefined || raw === '' ? today : parseCalendarDay(raw);
  if (!date) throw new BodyError('Invalid invoice date');
  return date;
}

/** The optional top-level `bankDetails` of a body, normalized; format checks are the route's. */
function optionalBankDetails(body: Record<string, unknown>): { bankDetails?: BankDetails } {
  if (body.bankDetails === undefined) return {};
  return { bankDetails: normalizeBankDetails(parseBankDetails(body.bankDetails)) };
}

export interface InvoiceCreateBody extends RecipientSelection {
  inputs: InvoiceContent;
  invoiceDate: Date;
  bankDetails?: BankDetails;
}

/** POST /api/invoice. A missing invoice date means today (UTC midnight of the server's day). */
export function parseInvoiceCreateBody(raw: unknown, today: Date): Parsed<InvoiceCreateBody> {
  return attempt(() => {
    if (!isRecord(raw) || !isRecord(raw.inputs)) throw new BodyError(INVALID_BODY);
    const inputs = invoiceContent(raw.inputs, true);
    return {
      ...recipientSelection(raw),
      inputs,
      invoiceDate: invoiceDate(raw.inputs, today),
      ...optionalBankDetails(raw),
    };
  });
}

/** POST /api/invoice/:id/revision: the revision needs its own invoice date. */
export function parseInvoiceRevisionBody(
  raw: unknown,
  today: Date,
): Parsed<{ inputs: InvoiceContent; invoiceDate: Date; bankDetails?: BankDetails }> {
  return attempt(() => {
    if (!isRecord(raw) || !isRecord(raw.inputs)) throw new BodyError(INVALID_BODY);
    return {
      inputs: invoiceContent(raw.inputs, true),
      invoiceDate: invoiceDate(raw.inputs, today),
      ...optionalBankDetails(raw),
    };
  });
}

/** Today's calendar day on the server, as UTC midnight (the convention for stored dates). */
export function todayAsCalendarDay(now = new Date()): Date {
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

/** Today's calendar day on the server as "YYYY-MM-DD". */
export function todayAsCalendarDayString(now = new Date()): string {
  return todayAsCalendarDay(now).toISOString().slice(0, 10);
}

/** Subject and text of an invoice email as edited by the user. */
export function parseEmailText(raw: unknown): Parsed<InvoiceEmailText> {
  return attempt(() => {
    if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
    const emailSubject = text(raw, 'emailSubject');
    const emailBody = text(raw, 'emailBody');
    if (
      /[\r\n]/.test(emailSubject) ||
      emailSubject.length > MAX_EMAIL_SUBJECT_LENGTH ||
      emailBody.length > MAX_EMAIL_BODY_LENGTH
    ) {
      throw new BodyError(INVALID_BODY);
    }
    if (!emailSubject.trim()) throw new BodyError('Email subject is required');
    return { emailSubject, emailBody };
  });
}

/** POST /api/email-settings/invoice-text: what the template placeholders are filled with. */
export function parseEmailTextValues(raw: unknown): Parsed<EmailTextValues> {
  return attempt(() => {
    if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
    return {
      emailSalutation: text(raw, 'emailSalutation'),
      name: text(raw, 'name'),
      title: text(raw, 'title'),
      email: text(raw, 'email'),
    };
  });
}

/** POST/PUT /api/invoice-draft: only the name is required; an edited email text is optional. */
export function parseDraftBody(raw: unknown): Parsed<
  RecipientSelection & {
    inputs: InvoiceContent;
    emailText?: InvoiceEmailText;
    bankDetails?: BankDetails;
  }
> {
  return attempt(() => {
    if (!isRecord(raw) || !isRecord(raw.inputs)) throw new BodyError(INVALID_BODY);
    const name = raw.inputs.name;
    if (typeof name !== 'string' || !name.trim()) throw new BodyError('Name is required');
    const body = {
      ...recipientSelection(raw),
      inputs: invoiceContent(raw.inputs, false),
      ...optionalBankDetails(raw),
    };
    if (raw.emailText === undefined) return body;
    const emailText = parseEmailText(raw.emailText);
    if ('error' in emailText) throw new BodyError(emailText.error);
    return { ...body, emailText: emailText.value };
  });
}

export interface DonorData {
  name: string;
  street: string;
  city: string;
}

export interface ReceiptBody {
  donorId?: number;
  donorData?: DonorData;
  inputs: ReceiptInputs;
  donationDate: Date;
}

function receiptInputs(raw: unknown): { inputs: ReceiptInputs; donationDate: Date } {
  if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
  const inputs: ReceiptInputs = {
    name: text(raw, 'name'),
    street: text(raw, 'street'),
    city: text(raw, 'city'),
    letterSalutation: text(raw, 'letterSalutation', ''),
    addressSalutation: optionalText(raw, 'addressSalutation') ?? null,
    donationAmountCents: integer(raw, 'donationAmountCents'),
    donationDate: text(raw, 'donationDate', ''),
    withCoverLetter: flag(raw, 'withCoverLetter'),
    treasurer: text(raw, 'treasurer', ''),
    charitablePurpose: text(raw, 'charitablePurpose', ''),
    taxOfficeName: text(raw, 'taxOfficeName', ''),
    taxNumber: text(raw, 'taxNumber', ''),
    exemptionDate: text(raw, 'exemptionDate', ''),
    assessmentPeriod: text(raw, 'assessmentPeriod', ''),
  };
  if (inputs.donationAmountCents <= 0) {
    throw new BodyError('Donation amount must be greater than 0');
  }
  const donationDate = parseCalendarDay(inputs.donationDate);
  if (!donationDate) throw new BodyError('Invalid donation date');
  // Without these the Zuwendungsbestätigung is not valid for the tax office
  if (!inputs.taxOfficeName.trim()) throw new BodyError('Tax office is required');
  if (!inputs.taxNumber.trim()) throw new BodyError('Tax number is required');
  if (!inputs.exemptionDate.trim()) throw new BodyError('Exemption date is required');
  return { inputs, donationDate };
}

/** POST /api/donation-receipt */
export function parseReceiptCreateBody(raw: unknown): Parsed<ReceiptBody> {
  return attempt(() => {
    if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
    const { inputs, donationDate } = receiptInputs(raw.inputs);
    const body: ReceiptBody = { inputs, donationDate };
    if (raw.donorId !== undefined && raw.donorId !== null) body.donorId = integer(raw, 'donorId');
    if (raw.donorData !== undefined && raw.donorData !== null) {
      if (!isRecord(raw.donorData)) throw new BodyError(INVALID_BODY);
      body.donorData = {
        name: text(raw.donorData, 'name'),
        street: text(raw.donorData, 'street', ''),
        city: text(raw.donorData, 'city', ''),
      };
    }
    return body;
  });
}

/** POST /api/donation-receipt/:id/revision */
export function parseReceiptRevisionBody(
  raw: unknown,
): Parsed<{ inputs: ReceiptInputs; donationDate: Date }> {
  return attempt(() => {
    if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
    return receiptInputs(raw.inputs);
  });
}

/** Settings PUTs: only the known keys, and every given value must be text. */
export function parseTextSettings<K extends string>(
  raw: unknown,
  keys: readonly K[],
): Parsed<Partial<Record<K, string>>> {
  return attempt(() => {
    if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
    const values: Partial<Record<K, string>> = {};
    for (const key of keys) {
      if (raw[key] === undefined) continue;
      values[key] = text(raw, key);
    }
    return values;
  });
}

const MAX_GROUP_NAME_LENGTH = 255;

/** PUT /api/admin/access: trimmed, unique, non-blank group names with known areas. */
export function parseAdminAccess(
  raw: unknown,
): Parsed<{ groups: { name: string; areas: AreaKey[] }[] }> {
  return attempt(() => {
    if (!isRecord(raw) || !Array.isArray(raw.groups)) throw new BodyError(INVALID_BODY);
    const seen = new Set<string>();
    const groups = raw.groups.map((item: unknown) => {
      if (!isRecord(item) || typeof item.name !== 'string' || !Array.isArray(item.areas)) {
        throw new BodyError(INVALID_BODY);
      }
      const name = item.name.trim();
      if (name === '') throw new BodyError('Group name must not be empty');
      if (name.length > MAX_GROUP_NAME_LENGTH) throw new BodyError('Group name is too long');
      if (seen.has(name)) throw new BodyError(`Group "${name}" is listed twice`);
      seen.add(name);
      const areas = [...new Set(item.areas as unknown[])].map((area) => {
        if (!isAreaKey(area)) throw new BodyError('Unknown area');
        return area;
      });
      return { name, areas };
    });
    return { groups };
  });
}

/**
 * Master-data PATCHes. `required` fields may be omitted but, when given, must be non-blank
 * text; `nullable` fields may also be null.
 */
export function parseMasterDataPatch<R extends string, N extends string>(
  raw: unknown,
  required: readonly R[],
  nullable: readonly N[],
): Parsed<Partial<Record<R, string>> & Partial<Record<N, string | null>>> {
  return attempt(() => {
    if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
    const values: Record<string, string | null> = {};
    for (const key of required) {
      if (raw[key] === undefined) continue;
      const value = text(raw, key);
      if (!value.trim()) throw new BodyError(`${capitalize(key)} is required`);
      values[key] = value;
    }
    for (const key of nullable) {
      const value = optionalText(raw, key);
      if (value !== undefined) values[key] = value;
    }
    return values as Partial<Record<R, string>> & Partial<Record<N, string | null>>;
  });
}

function capitalize(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** PATCH /api/invoice/:id/paid: `{ paid: boolean }`. */
export function parsePaidBody(raw: unknown): Parsed<boolean> {
  return attempt(() => {
    if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
    return flag(raw, 'paid');
  });
}

/** Import settings for bank bookings: a known encoding and delimiter, four column names. */
export function parseBookingImportSettings(raw: unknown): Parsed<BookingImportSettings> {
  return attempt(() => {
    if (!isRecord(raw) || !isRecord(raw.columns)) throw new BodyError(INVALID_BODY);
    const encoding = BOOKING_ENCODINGS.find((value) => value === raw.encoding);
    const delimiter = BOOKING_DELIMITERS.find((value) => value === raw.delimiter);
    if (!encoding || !delimiter) throw new BodyError(INVALID_BODY);
    const source = raw.columns;
    const columns = {} as BookingColumns;
    for (const key of BOOKING_COLUMN_KEYS) {
      const name = text(source, key);
      if (name.length > MAX_COLUMN_NAME_LENGTH) throw new BodyError(INVALID_BODY);
      columns[key] = name;
    }
    return { encoding, delimiter, columns };
  });
}

/** The club's direct debit settings, normalized; an error carries the validation message. */
export function parseCreditor(raw: unknown): Parsed<DirectDebitCreditor> {
  const parsed = attempt(() => {
    if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
    return {
      name: text(raw, 'name', '').trim(),
      iban: normalizeIban(text(raw, 'iban', '')),
      bic: text(raw, 'bic', '').trim().toUpperCase(),
      creditorId: normalizeIban(text(raw, 'creditorId', '')),
    };
  });
  if ('error' in parsed) return parsed;
  const error = validateCreditor(parsed.value);
  return error ? { error } : parsed;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface DirectDebitExportBody {
  invoiceIds: number[];
  /** YYYY-MM-DD */
  collectionDate: string;
}

/** POST /api/direct-debit/export: distinct invoice ids and a real calendar day. */
export function parseDirectDebitExportBody(raw: unknown): Parsed<DirectDebitExportBody> {
  return attempt(() => {
    if (!isRecord(raw) || !Array.isArray(raw.invoiceIds)) throw new BodyError(INVALID_BODY);
    const invoiceIds = raw.invoiceIds.map((id: unknown) => {
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
        throw new BodyError(INVALID_BODY);
      }
      return id;
    });
    if (new Set(invoiceIds).size !== invoiceIds.length) throw new BodyError(INVALID_BODY);
    const collectionDate = text(raw, 'collectionDate');
    if (!ISO_DAY.test(collectionDate) || !parseCalendarDay(collectionDate)) {
      throw new BodyError(INVALID_BODY);
    }
    if (invoiceIds.length === 0) throw new BodyError('Select at least one invoice');
    return { invoiceIds, collectionDate };
  });
}

/** One incoming booking as the browser read it from the file. */
function booking(item: unknown): Booking {
  if (!isRecord(item)) throw new BodyError(INVALID_BODY);
  const date = text(item, 'date');
  if (!ISO_DAY.test(date) || !parseCalendarDay(date)) throw new BodyError(INVALID_BODY);
  const row = integer(item, 'row');
  const amountCents = integer(item, 'amountCents');
  if (row < 1 || amountCents <= 0) throw new BodyError(INVALID_BODY);
  return { row, date, payer: text(item, 'payer'), purpose: text(item, 'purpose'), amountCents };
}

/** POST /api/invoice-payment/match: the incoming bookings of the file. */
export function parseMatchBody(raw: unknown): Parsed<Booking[]> {
  return attempt(() => {
    if (!isRecord(raw) || !Array.isArray(raw.bookings)) throw new BodyError(INVALID_BODY);
    if (raw.bookings.length > MAX_BOOKINGS_PER_MATCH) {
      throw new BodyError(`At most ${MAX_BOOKINGS_PER_MATCH} bookings per match`);
    }
    return raw.bookings.map(booking);
  });
}

/**
 * POST /api/invoice-payment/confirm: which booking paid which invoice, every invoice once.
 * The error is the code to answer.
 */
export function parseConfirmBody(raw: unknown): Parsed<ConfirmedPayment[]> {
  try {
    const items = isRecord(raw) ? raw.payments : undefined;
    if (!Array.isArray(items) || items.length === 0) return { error: 'MISSING_IDS' };
    const payments = items.map((item: unknown): ConfirmedPayment => {
      if (!isRecord(item)) throw new BodyError(INVALID_BODY);
      const invoiceId = integer(item, 'invoiceId');
      if (invoiceId < 1) throw new BodyError(INVALID_BODY);
      return { invoiceId, booking: booking(item.booking) };
    });
    if (new Set(payments.map((payment) => payment.invoiceId)).size !== payments.length) {
      return { error: 'DUPLICATE_IDS' };
    }
    return { value: payments };
  } catch (err) {
    if (err instanceof BodyError) return { error: 'MISSING_IDS' };
    throw err;
  }
}

/** Bank details of a form: every field is text, a missing one is empty. */
function parseBankDetails(raw: unknown): BankDetails {
  if (!isRecord(raw)) throw new BodyError(INVALID_BODY);
  return {
    accountHolder: text(raw, 'accountHolder', ''),
    iban: text(raw, 'iban', ''),
    bic: text(raw, 'bic', ''),
    mandateReference: text(raw, 'mandateReference', ''),
    mandateSignatureDate: text(raw, 'mandateSignatureDate', ''),
  };
}

export type RecipientPatch = Partial<
  Record<'name' | 'street' | 'city', string> & Record<'email' | 'salutation', string | null>
> & { bankDetails?: BankDetails };

/**
 * PATCH /api/invoice-recipient/:id: the master data fields plus optional bank details, which are
 * normalized and validated here (incomplete details are fine). `today` is "YYYY-MM-DD".
 */
export function parseRecipientPatch(raw: unknown, today: string): Parsed<RecipientPatch> {
  const fields = parseMasterDataPatch(
    raw,
    ['name', 'street', 'city'] as const,
    ['email', 'salutation'] as const,
  );
  if ('error' in fields) return fields;
  if (!isRecord(raw) || raw.bankDetails === undefined) return fields;
  const record = raw;
  return attempt(() => {
    const bankDetails = normalizeBankDetails(parseBankDetails(record.bankDetails));
    const error = validateBankDetails(bankDetails, false, today);
    if (error) throw new BodyError(error);
    return { ...fields.value, bankDetails };
  });
}
