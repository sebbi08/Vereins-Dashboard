import { apiFetch } from './helpers';

describe('Settings', () => {
  beforeEach(async () => {
    await browser.url('/donation-receipt/settings');
  });

  it('shows the page heading', async () => {
    const heading = await $('h2=Donation Receipt Settings');
    await expect(heading).toBeDisplayed();
  });

  it('shows the Association Data form section', async () => {
    const sectionHeading = await $('h3=Association Data (Pre-fill)');
    await expect(sectionHeading).toBeDisplayed();
  });

  it('shows all association data input fields', async () => {
    const labels = [
      'Treasurer',
      'Charitable Purpose',
      'Tax Office',
      'Tax Number',
      'Assessment Period',
    ];

    for (const label of labels) {
      const labelEl = await $(`label*=${label}`);
      await expect(labelEl).toBeDisplayed();
    }
  });

  it('shows the Save button', async () => {
    const btn = await $('button=Save');
    await expect(btn).toBeDisplayed();
    await expect(btn).toBeClickable();
  });

  it('shows the Templates section', async () => {
    await (await $('button=Templates')).click();
    const sectionHeading = await $('h3=Templates');
    await expect(sectionHeading).toBeDisplayed();
  });

  it('shows ANSCHREIBEN and QUITTUNG template sections', async () => {
    await (await $('button=Templates')).click();
    const coverLetter = await $('p=Cover Letter (.docx)');
    const receipt = await $('p=Donation Receipt (.pdf)');
    await expect(coverLetter).toBeDisplayed();
    await expect(receipt).toBeDisplayed();
  });

  it('shows "No template uploaded" for each template type initially', async () => {
    await (await $('button=Templates')).click();
    const noTemplateMessages = await $$('p=No template uploaded');
    expect(noTemplateMessages.length).toBe(2);
  });

  it('saves settings and shows success message', async () => {
    // Find the Treasurer input by its label
    const treasurerLabel = await $('label*=Treasurer');
    const forAttr = await treasurerLabel.getAttribute('for');
    const input = forAttr ? await $(`#${forAttr}`) : await $('input[type="text"]');

    await input.clearValue();
    await input.setValue('Max Mustermann');

    const saveBtn = await $('button=Save');
    await saveBtn.click();

    await browser.waitUntil(async () => (await $('body').getText()).includes('Settings saved'), {
      timeout: 10000,
      timeoutMsg: 'Success toast did not appear',
    });
  });
});

describe('Administration: email server (SMTP)', () => {
  it('saves the SMTP settings on the admin page', async () => {
    const preset = await apiFetch('/api/admin/smtp', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ smtpHost: 'smtp.before.example' }),
    });
    expect(preset.status).toBe(200);

    await browser.url('/admin');
    const host = await $('#smtp-host');
    // The stored value shows once the form has loaded
    await expect(host).toHaveValue('smtp.before.example');
    await host.setValue('smtp.example.org');
    await $('[data-testid="save-smtp"]').click();

    await browser.waitUntil(
      async () => (await $('body').getText()).includes('SMTP settings saved'),
      { timeoutMsg: 'Success toast did not appear' },
    );
    const saved = await (await apiFetch('/api/admin/smtp')).json();
    expect(saved.smtpHost).toBe('smtp.example.org');
  });
});
