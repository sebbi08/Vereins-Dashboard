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

  it.each(['DE89-3704-0044-0532-0130-00', 'DE89.370400440532013000', 'DE89_370400440532013000'])(
    'rejects the IBAN %s with separators other than spaces',
    (iban) => {
      expect(isValidIban(iban)).toBe(false);
    },
  );

  it.each([
    ['zero-width space', '\u200B'],
    ['soft hyphen', '\u00AD'],
  ])('strips an invisible %s from a pasted IBAN', (_name, junk) => {
    const pasted = `DE89 3704 0044 0532 0130 00${junk}`;
    expect(normalizeIban(pasted)).toBe('DE89370400440532013000');
    expect(isValidIban(pasted)).toBe(true);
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

const MANDATE_SLASHES = 'Mandate reference must not start with / or contain //';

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
    [{ mandateReference: '/MV-007' }, MANDATE_SLASHES],
    [{ mandateReference: 'MV//007' }, MANDATE_SLASHES],
    [{ mandateReference: 'a'.repeat(36) }, 'Mandate reference must be at most 35 characters'],
    [{ accountHolder: 'a'.repeat(71) }, 'Account holder must be at most 70 characters'],
    [{ mandateSignatureDate: '2026-02-30' }, 'Mandate signature date is invalid'],
    [{ mandateSignatureDate: '2026-12-04' }, 'Mandate signature date must not be in the future'],
  ] as const)('rejects %j', (change, message) => {
    for (const complete of [true, false]) {
      expect(validateBankDetails({ ...VALID, ...change }, complete, TODAY)).toBe(message);
    }
  });

  it('accepts a BIC of the IBAN country, or of a territory the IBAN country includes', () => {
    expect(validateBankDetails({ ...VALID, bic: 'COBADEFF' }, true, TODAY)).toBeNull();
    const french = { ...VALID, iban: 'FR1420041010050500013M02606' };
    expect(validateBankDetails({ ...french, bic: 'BNPAFRPP' }, true, TODAY)).toBeNull();
    expect(validateBankDetails({ ...french, bic: 'BNPAGPGP' }, true, TODAY)).toBeNull();
    const british = { ...VALID, iban: 'GB29NWBK60161331926819' };
    expect(validateBankDetails({ ...british, bic: 'NWBKJESH' }, true, TODAY)).toBeNull();
  });

  it('rejects a BIC of another country than the IBAN', () => {
    for (const complete of [true, false]) {
      expect(validateBankDetails({ ...VALID, bic: 'BNPAFRPP' }, complete, TODAY)).toBe(
        'BIC does not match the IBAN country',
      );
    }
    // a territory belongs only to its own country: a German IBAN with a GP bank does not match
    expect(validateBankDetails({ ...VALID, bic: 'BNPAGPGP' }, true, TODAY)).toBe(
      'BIC does not match the IBAN country',
    );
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
    [{ bic: 'BNPAFRPP' }, 'BIC does not match the IBAN country'],
  ])('rejects %j', (change, message) => {
    expect(validateCreditor({ ...creditor, ...change })).toBe(message);
  });

  it('accepts a club BIC of the IBAN country or an included territory', () => {
    expect(validateCreditor({ ...creditor, bic: 'COBADEFFXXX' })).toBeNull();
    expect(
      validateCreditor({ ...creditor, iban: 'FI2112345600000785', bic: 'AABAAX22' }),
    ).toBeNull();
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
