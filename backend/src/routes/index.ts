import { Router, type Request } from 'express';
import type { AreaKey, TemplateType } from 'shared';
import { templateArea } from '../auth/areas.js';
import { requireAreas, type AreaRule } from '../auth/middleware.js';
import { createAdminRouter } from './admin.js';
import { directDebitRouter } from './directDebit.js';
import { donationReceiptRouter } from './donationReceipt.js';
import { donorRouter } from './donor.js';
import { emailSettingsRouter } from './emailSettings.js';
import { instructorRouter } from './instructor.js';
import { invoiceRouter } from './invoice.js';
import { invoiceDraftRouter } from './invoiceDraft.js';
import { invoicePaymentRouter } from './invoicePayment.js';
import { invoiceRecipientRouter } from './invoiceRecipient.js';
import { settingsRouter } from './settings.js';
import { templatesRouter } from './templates.js';

const TEMPLATE_TYPES: readonly TemplateType[] = ['ANSCHREIBEN', 'QUITTUNG', 'RECHNUNG'];

function isTemplateType(value: string): value is TemplateType {
  return (TEMPLATE_TYPES as readonly string[]).includes(value);
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment; // Express answers 400 when it has to decode such a parameter
  }
}

/**
 * The path below the mount as lower-case segments, decoded like Express decodes route parameters.
 * Express matches routes case-insensitively and ignores a trailing slash, so the rules do too.
 */
function pathSegments(req: Request): string[] {
  return req.path
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => decodeSegment(segment).toLowerCase());
}

/** `/:id/invoice-prefill` fills an invoice from instructor data, so it needs both areas. */
function instructorAreas(req: Request): readonly AreaKey[] {
  const segments = pathSegments(req);
  return segments.length === 2 && segments[1] === 'invoice-prefill'
    ? ['instructor', 'invoice']
    : ['instructor'];
}

/** `/` holds the donation receipt settings; the other pages belong to invoices. */
function settingsAreas(req: Request): readonly AreaKey[] | null {
  const segments = pathSegments(req);
  if (segments.length === 0) return ['donation-receipt'];
  if (segments.length === 1 && ['booking-import', 'direct-debit'].includes(segments[0])) {
    return ['invoice'];
  }
  return null;
}

/**
 * The list is open to every signed-in user; a single template (`/:type/...`, `/preview/:type`)
 * belongs to the area of its document type. An unknown type needs no area: the route answers 400.
 */
function templateAreas(req: Request): readonly AreaKey[] {
  const segments = pathSegments(req);
  if (segments.length === 0) return [];
  const type = (
    segments[0] === 'preview' && segments.length > 1 ? segments[1] : segments[0]
  ).toUpperCase();
  return isTemplateType(type) ? [templateArea(type)] : [];
}

/** Every router under `/api` that needs a session, with the areas it requires. */
export function apiMounts(
  adminGroup: string,
): readonly { path: string; router: Router; areas: AreaRule }[] {
  return [
    { path: '/direct-debit', router: directDebitRouter, areas: ['invoice'] },
    { path: '/invoice', router: invoiceRouter, areas: ['invoice'] },
    { path: '/invoice-draft', router: invoiceDraftRouter, areas: ['invoice'] },
    { path: '/invoice-payment', router: invoicePaymentRouter, areas: ['invoice'] },
    { path: '/invoice-recipient', router: invoiceRecipientRouter, areas: ['invoice'] },
    { path: '/email-settings', router: emailSettingsRouter, areas: ['invoice'] },
    { path: '/donation-receipt', router: donationReceiptRouter, areas: ['donation-receipt'] },
    { path: '/donor', router: donorRouter, areas: ['donation-receipt'] },
    { path: '/instructor', router: instructorRouter, areas: instructorAreas },
    { path: '/settings', router: settingsRouter, areas: settingsAreas },
    { path: '/templates', router: templatesRouter, areas: templateAreas },
    { path: '/admin', router: createAdminRouter(adminGroup), areas: ['admin'] },
  ];
}

export function createApiRouter(adminGroup: string): Router {
  const router = Router();
  for (const mount of apiMounts(adminGroup)) {
    router.use(mount.path, requireAreas(mount.areas), mount.router);
  }
  return router;
}
