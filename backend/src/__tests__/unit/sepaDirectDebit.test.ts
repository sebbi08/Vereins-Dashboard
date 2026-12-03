// The schema is the German banking committee's (DK/GBIC) technical validation subset of ISO 20022
// pain.008.001.08, the profile banks check SEPA direct debit files against.
// Source: DK-TVS_SEPA_GBIC_5zzglISO_Originale.zip from
// https://www.ebics.de/de/datenformate/ergaenzende-dokumente
// (file pain.008.001.08_GBIC_5.xsd, dated 2025-04-01).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateXML } from 'xmllint-wasm';
import { describe, expect, it } from 'vitest';
import {
  buildDirectDebitXml,
  directDebitMessageId,
  type DirectDebitLine,
} from '../../services/sepaDirectDebit';

const xsd = readFileSync(resolve(__dirname, '../fixtures/pain.008.001.08.xsd'), 'utf8');

const CREDITOR = {
  name: 'Musikverein Beispiel e.V.',
  iban: 'DE89370400440532013000',
  bic: '',
  creditorId: 'DE98ZZZ09999999999',
};

const LINES: DirectDebitLine[] = [
  {
    invoiceNumber: '12 / 2026',
    title: 'Raummiete Dezember',
    amountCents: 31200,
    accountHolder: 'Max Mustermann',
    iban: 'DE02120300000000202051',
    bic: null,
    mandateReference: 'MANDAT-1',
    mandateSignatureDate: '2025-03-14',
  },
  {
    invoiceNumber: '13 / 2026',
    title: 'Unterricht',
    amountCents: 20850,
    accountHolder: 'Erika Musterfrau',
    iban: 'DE02500105170137075030',
    bic: 'INGDDEFFXXX',
    mandateReference: 'MANDAT-2',
    mandateSignatureDate: '2025-04-01',
  },
];

function build(lines = LINES): string {
  return buildDirectDebitXml({
    messageId: 'MVD-DD-7-20261203090501',
    createdAt: new Date(2026, 11, 3, 9, 5, 1),
    collectionDate: '2026-12-07',
    creditor: CREDITOR,
    lines,
  });
}

async function expectValid(xml: string) {
  const { valid, errors } = await validateXML({
    xml: [{ fileName: 'dd.xml', contents: xml }],
    schema: [xsd],
  });
  expect(errors).toEqual([]);
  expect(valid).toBe(true);
}

describe('buildDirectDebitXml', () => {
  const xml = build();

  it('produces a file valid against pain.008.001.08.xsd', async () => {
    await expectValid(xml);
  });

  it('stays valid with umlauts, ß, &, accents and emoji in names and titles', async () => {
    const messy = build([
      {
        ...LINES[0],
        accountHolder: 'Jörg Müßig & Söhne Zoë 🎵',
        title: 'Café <Miete> & Nebenkosten für Grüße 🎵',
      },
    ]);
    await expectValid(messy);
    expect(messy).toContain('<Nm>Joerg Muessig Soehne Zoe</Nm>');
    expect(messy).not.toContain('🎵');
  });

  it('writes the creditor, its id and transliterated names', () => {
    expect(xml).toContain('<Id>DE98ZZZ09999999999</Id>');
    expect(xml).toContain('<Nm>Musikverein Beispiel e.V.</Nm>');
    expect(xml).toContain('<Nm>Max Mustermann</Nm>');
    expect(xml).toContain('<Nm>Erika Musterfrau</Nm>');
    expect(xml).toContain('<MndtId>MANDAT-1</MndtId>');
    expect(xml).toContain('<DtOfSgntr>2025-03-14</DtOfSgntr>');
  });

  it('books each debit separately as recurring core debits', () => {
    expect(xml).toContain('<BtchBookg>false</BtchBookg>');
    expect(xml).toContain('<SeqTp>RCUR</SeqTp>');
    expect(xml).toContain('<LclInstrm><Cd>CORE</Cd></LclInstrm>');
    expect(xml).toContain('<ReqdColltnDt>2026-12-07</ReqdColltnDt>');
  });

  it('writes amounts in euros and the control sum', () => {
    expect(xml).toContain('<InstdAmt Ccy="EUR">312.00</InstdAmt>');
    expect(xml).toContain('<InstdAmt Ccy="EUR">208.50</InstdAmt>');
    expect(xml).toContain('<CtrlSum>520.50</CtrlSum>');
    expect(xml).toContain('<NbOfTxs>2</NbOfTxs>');
  });

  it('uses the invoice number as reference and in the purpose', () => {
    expect(xml).toContain('<EndToEndId>12/2026</EndToEndId>');
    expect(xml).toContain('<Ustrd>RE 12 / 2026 Raummiete Dezember</Ustrd>');
  });

  it('sends the BIC only when known', () => {
    expect(xml).toContain('<BICFI>INGDDEFFXXX</BICFI>');
    expect(xml.match(/<BICFI>/g)).toHaveLength(1);
  });

  it('sends no postal address', () => {
    expect(xml).not.toContain('<PstlAdr>');
  });
});

describe('directDebitMessageId', () => {
  it('builds the message id', () => {
    expect(directDebitMessageId(7, new Date(2026, 11, 3, 9, 5, 1))).toBe('MVD-DD-7-20261203090501');
  });
});
