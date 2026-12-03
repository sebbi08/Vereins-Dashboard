import { describe, expect, it } from 'vitest';
import {
  bankDetailsComplete,
  defaultCollectionDate,
  isValidBic,
  isValidCreditorId,
  isValidIban,
  normalizeBankDetails,
  normalizeIban,
  toSepaText,
  validateBankDetails,
  validateCreditor,
} from '../../../../shared/src/sepa';
import type { BankDetails } from '../../../../shared/src';

const TODAY = '2026-12-03';
const VALID: BankDetails = {
  accountHolder: 'Erika Mustermann',
  iban: 'DE89370400440532013000',
  bic: 'COBADEFFXXX',
  mandateReference: 'MV-007',
  mandateSignatureDate: '2026-01-15',
};

describe('IBAN, creditor id and BIC', () => {
  it('normalizes a pasted IBAN', () => {
    expect(normalizeIban(' de89 3704 0044 0532 0130 00 ')).toBe('DE89370400440532013000');
  });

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
});

describe('normalizeBankDetails', () => {
  it('trims, strips IBAN whitespace and upper-cases the BIC', () => {
    expect(
      normalizeBankDetails({
        accountHolder: '  Erika  ',
        iban: ' de89 3704 0044 0532 0130 00',
        bic: ' cobadeff ',
        mandateReference: ' MV-007 ',
        mandateSignatureDate: ' 2026-01-15 ',
      }),
    ).toEqual({
      accountHolder: 'Erika',
      iban: 'DE89370400440532013000',
      bic: 'COBADEFF',
      mandateReference: 'MV-007',
      mandateSignatureDate: '2026-01-15',
    });
  });
});

describe('validateBankDetails', () => {
  const EMPTY: BankDetails = {
    accountHolder: '',
    iban: '',
    bic: '',
    mandateReference: '',
    mandateSignatureDate: '',
  };

  it('accepts complete valid details', () => {
    expect(validateBankDetails(VALID, true, TODAY)).toBeNull();
  });

  it.each([
    ['accountHolder', 'Account holder is required'],
    ['iban', 'IBAN is required'],
    ['mandateReference', 'Mandate reference is required'],
    ['mandateSignatureDate', 'Mandate signature date is required'],
  ] as const)('requires %s when complete', (field, message) => {
    expect(validateBankDetails({ ...VALID, [field]: '' }, true, TODAY)).toBe(message);
  });

  it('allows empty details when not complete, but not a bad IBAN', () => {
    expect(validateBankDetails(EMPTY, false, TODAY)).toBeNull();
    expect(validateBankDetails({ ...EMPTY, iban: 'DE88370400440532013000' }, false, TODAY)).toBe(
      'IBAN is invalid',
    );
  });

  it.each([
    [{ bic: 'XX' }, 'BIC is invalid'],
    [{ mandateReference: 'MV_007' }, 'Mandate reference contains characters SEPA does not allow'],
    [{ mandateReference: 'a'.repeat(36) }, 'Mandate reference must be at most 35 characters'],
    [{ accountHolder: 'a'.repeat(71) }, 'Account holder must be at most 70 characters'],
    [{ mandateSignatureDate: '2026-02-30' }, 'Mandate signature date is invalid'],
    [{ mandateSignatureDate: '2026-12-04' }, 'Mandate signature date must not be in the future'],
  ] as const)('rejects %j', (change, message) => {
    for (const complete of [true, false]) {
      expect(validateBankDetails({ ...VALID, ...change }, complete, TODAY)).toBe(message);
    }
  });
});

describe('bankDetailsComplete', () => {
  const recipient = {
    accountHolder: 'A',
    iban: 'DE89370400440532013000',
    mandateReference: 'M1',
    mandateSignatureDate: '2026-01-15',
  };

  it('is true only when holder, IBAN, reference and date are set', () => {
    expect(bankDetailsComplete(recipient)).toBe(true);
    expect(bankDetailsComplete({ ...recipient, accountHolder: null })).toBe(false);
    expect(bankDetailsComplete({ ...recipient, iban: '' })).toBe(false);
    expect(bankDetailsComplete({ ...recipient, mandateReference: null })).toBe(false);
    expect(bankDetailsComplete({ ...recipient, mandateSignatureDate: '' })).toBe(false);
  });
});

describe('validateCreditor', () => {
  const creditor = {
    name: 'Musikverein',
    iban: 'DE89370400440532013000',
    bic: '',
    creditorId: 'DE98ZZZ09999999999',
  };

  it('accepts a valid creditor', () => {
    expect(validateCreditor(creditor)).toBeNull();
  });

  it.each([
    [{ name: '' }, 'Club name is required'],
    [{ name: 'a'.repeat(71) }, 'Club name must be at most 70 characters'],
    [{ iban: '' }, 'Club IBAN is required'],
    [{ creditorId: '' }, 'Creditor ID is required'],
    [{ iban: 'DE88370400440532013000' }, 'Club IBAN is invalid'],
    [{ creditorId: 'DE97ZZZ09999999999' }, 'Creditor ID is invalid'],
    [{ bic: 'XX' }, 'BIC is invalid'],
  ])('rejects %j', (change, message) => {
    expect(validateCreditor({ ...creditor, ...change })).toBe(message);
  });
});

describe('toSepaText', () => {
  it('transliterates to the SEPA character set', () => {
    expect(toSepaText('Müller-Lüdenscheidt & Söhne', 70)).toBe('Mueller-Luedenscheidt Soehne');
    expect(toSepaText('Straße Zoë 🎵 Café', 70)).toBe('Strasse Zoe Cafe');
    expect(toSepaText('a'.repeat(150), 140)).toHaveLength(140);
  });

  it('treats decomposed umlauts like precomposed ones', () => {
    expect(toSepaText('Müller Öl', 70)).toBe('Mueller Oel');
  });
});

describe('defaultCollectionDate', () => {
  it('is the third day, skipping weekends', () => {
    expect(defaultCollectionDate('2026-12-03')).toBe('2026-12-07');
    expect(defaultCollectionDate('2026-12-01')).toBe('2026-12-04');
    expect(defaultCollectionDate('2026-12-02')).toBe('2026-12-07');
  });
});
