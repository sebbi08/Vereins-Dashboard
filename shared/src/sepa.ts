import * as SEPA from 'sepa';
import type { BankDetails, DirectDebitCreditor, InvoiceRecipientDto } from './index.js';

export const MAX_SEPA_NAME_LENGTH = 70;
export const MAX_SEPA_PURPOSE_LENGTH = 140;
export const MAX_MANDATE_REFERENCE_LENGTH = 35;

const MANDATE_REFERENCE_PATTERN = /^[A-Za-z0-9+?/\-:().,' ]+$/;
const IBAN_PATTERN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const BIC_PATTERN = /^[A-Z0-9]{8}([A-Z0-9]{3})?$/;

export function normalizeIban(value: string): string {
  return value.replace(/[\s\p{Cf}]+/gu, '').toUpperCase();
}

export function isValidIban(value: string): boolean {
  const iban = normalizeIban(value);
  return IBAN_PATTERN.test(iban) && SEPA.validateIBAN(iban);
}

export function isValidCreditorId(value: string): boolean {
  return SEPA.validateCreditorID(normalizeIban(value));
}

export function isValidBic(value: string): boolean {
  return BIC_PATTERN.test(value.toUpperCase());
}

/** Territories whose banks have BICs of their own but use the IBAN of the listed country. */
const IBAN_COUNTRY_TERRITORIES: Record<string, readonly string[]> = {
  FI: ['AX'],
  FR: ['GF', 'GP', 'MQ', 'RE', 'PF', 'TF', 'YT', 'NC', 'BL', 'MF', 'PM', 'WF'],
  GB: ['IM', 'JE', 'GG'],
};

export const BIC_COUNTRY_MISMATCH = 'BIC does not match the IBAN country';

/**
 * True when the BIC's country (characters 5–6) is the IBAN's country or one of its
 * territories. The `sepa` library refuses any other pair when it writes the file.
 */
export function bicMatchesIbanCountry(bic: string, iban: string): boolean {
  const bicCountry = bic.toUpperCase().slice(4, 6);
  const ibanCountry = normalizeIban(iban).slice(0, 2);
  return (
    bicCountry === ibanCountry || (IBAN_COUNTRY_TERRITORIES[ibanCountry] ?? []).includes(bicCountry)
  );
}

export function normalizeBankDetails(d: BankDetails): BankDetails {
  return {
    accountHolder: d.accountHolder.trim(),
    iban: normalizeIban(d.iban.trim()),
    bic: d.bic.trim().toUpperCase(),
    mandateReference: d.mandateReference.trim(),
    mandateSignatureDate: d.mandateSignatureDate.trim(),
  };
}

/** True for a real calendar day written as YYYY-MM-DD. */
function isCalendarDay(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * Checks normalized bank details. With `complete`, holder, IBAN and mandate are required;
 * otherwise empty fields are fine but anything filled in must be valid.
 */
export function validateBankDetails(
  d: BankDetails,
  complete: boolean,
  today: string,
): string | null {
  if (complete) {
    if (!d.accountHolder) return 'Account holder is required';
    if (!d.iban) return 'IBAN is required';
    if (!d.mandateReference) return 'Mandate reference is required';
    if (!d.mandateSignatureDate) return 'Mandate signature date is required';
  }
  if (d.accountHolder.length > MAX_SEPA_NAME_LENGTH) {
    return `Account holder must be at most ${MAX_SEPA_NAME_LENGTH} characters`;
  }
  if (d.iban && !isValidIban(d.iban)) return 'IBAN is invalid';
  if (d.bic && !isValidBic(d.bic)) return 'BIC is invalid';
  if (d.bic && d.iban && !bicMatchesIbanCountry(d.bic, d.iban)) return BIC_COUNTRY_MISMATCH;
  if (d.mandateReference) {
    if (d.mandateReference.length > MAX_MANDATE_REFERENCE_LENGTH) {
      return `Mandate reference must be at most ${MAX_MANDATE_REFERENCE_LENGTH} characters`;
    }
    if (!MANDATE_REFERENCE_PATTERN.test(d.mandateReference)) {
      return 'Mandate reference contains characters SEPA does not allow';
    }
    if (d.mandateReference.startsWith('/') || d.mandateReference.includes('//')) {
      return 'Mandate reference must not start with / or contain //';
    }
  }
  if (d.mandateSignatureDate) {
    if (!isCalendarDay(d.mandateSignatureDate)) return 'Mandate signature date is invalid';
    if (d.mandateSignatureDate > today) return 'Mandate signature date must not be in the future';
  }
  return null;
}

export function bankDetailsComplete(
  r: Pick<
    InvoiceRecipientDto,
    'accountHolder' | 'iban' | 'mandateReference' | 'mandateSignatureDate'
  >,
): boolean {
  return Boolean(r.accountHolder && r.iban && r.mandateReference && r.mandateSignatureDate);
}

export function validateCreditor(c: DirectDebitCreditor): string | null {
  if (!c.name) return 'Club name is required';
  if (c.name.length > MAX_SEPA_NAME_LENGTH) {
    return `Club name must be at most ${MAX_SEPA_NAME_LENGTH} characters`;
  }
  if (!c.iban) return 'Club IBAN is required';
  if (!isValidIban(c.iban)) return 'Club IBAN is invalid';
  if (c.bic && !isValidBic(c.bic)) return 'BIC is invalid';
  if (c.bic && !bicMatchesIbanCountry(c.bic, c.iban)) return BIC_COUNTRY_MISMATCH;
  if (!c.creditorId) return 'Creditor ID is required';
  if (!isValidCreditorId(c.creditorId)) return 'Creditor ID is invalid';
  return null;
}

/** Transliterates text to the SEPA character set and cuts it to `maxLength`. */
export function toSepaText(value: string, maxLength: number): string {
  return value
    .normalize('NFC')
    .replace(
      /[äöüÄÖÜß]/g,
      (c) => ({ ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' })[c] ?? c,
    )
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9 +?/\-:().,']/g, ' ')
    .replace(/ +/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trimEnd();
}

/** The third day after `today`, moved to the next Monday when it falls on a weekend. */
export function defaultCollectionDate(today: string): string {
  const [year, month, day] = today.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + 3));
  const weekday = date.getUTCDay();
  if (weekday === 6) date.setUTCDate(date.getUTCDate() + 2);
  if (weekday === 0) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
