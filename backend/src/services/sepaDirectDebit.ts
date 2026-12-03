import * as SEPA from 'sepa';
import type { DirectDebitCreditor } from 'shared';
import {
  MAX_SEPA_NAME_LENGTH,
  MAX_SEPA_PURPOSE_LENGTH,
  normalizeIban,
  toSepaText,
} from '../../../shared/src/sepa.js';

export interface DirectDebitLine {
  invoiceNumber: string;
  title: string;
  amountCents: number;
  accountHolder: string;
  iban: string;
  bic: string | null;
  mandateReference: string;
  mandateSignatureDate: string; // YYYY-MM-DD
}

/** A YYYY-MM-DD day as local midnight, so the library prints the same day. */
function localDay(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** The pain.008.001.08 file for the given debits: one payment block, every debit booked alone. */
export function buildDirectDebitXml(input: {
  messageId: string;
  createdAt: Date;
  collectionDate: string; // YYYY-MM-DD
  creditor: DirectDebitCreditor;
  lines: DirectDebitLine[];
}): string {
  const { creditor } = input;
  const creditorName = toSepaText(creditor.name, MAX_SEPA_NAME_LENGTH);

  const doc = new SEPA.Document('pain.008.001.08');
  doc.grpHdr.id = input.messageId;
  doc.grpHdr.created = input.createdAt;
  doc.grpHdr.initiatorName = creditorName;

  const info = doc.createPaymentInfo();
  info.collectionDate = localDay(input.collectionDate);
  info.creditorIBAN = normalizeIban(creditor.iban);
  if (creditor.bic) info.creditorBIC = creditor.bic.toUpperCase();
  info.creditorName = creditorName;
  info.creditorId = normalizeIban(creditor.creditorId);
  info.sequenceType = 'RCUR';
  info.batchBooking = false;
  info.localInstrumentation = 'CORE';
  doc.addPaymentInfo(info);

  for (const line of input.lines) {
    const tx = info.createTransaction();
    tx.debtorName = toSepaText(line.accountHolder, MAX_SEPA_NAME_LENGTH);
    tx.debtorIBAN = normalizeIban(line.iban);
    if (line.bic) tx.debtorBIC = line.bic.toUpperCase();
    tx.mandateId = line.mandateReference;
    tx.mandateSignatureDate = localDay(line.mandateSignatureDate);
    tx.amount = line.amountCents / 100;
    tx.remittanceInfo = toSepaText(
      `RE ${line.invoiceNumber} ${line.title}`,
      MAX_SEPA_PURPOSE_LENGTH,
    );
    tx.end2endId = line.invoiceNumber.replace(/\s+/g, '');
    info.addTransaction(tx);
  }

  return doc.toString();
}

function twoDigits(n: number): string {
  return String(n).padStart(2, '0');
}

export function directDebitMessageId(exportId: number, createdAt: Date): string {
  const stamp =
    `${createdAt.getFullYear()}${twoDigits(createdAt.getMonth() + 1)}${twoDigits(createdAt.getDate())}` +
    `${twoDigits(createdAt.getHours())}${twoDigits(createdAt.getMinutes())}${twoDigits(createdAt.getSeconds())}`;
  return `MVD-DD-${exportId}-${stamp}`;
}
