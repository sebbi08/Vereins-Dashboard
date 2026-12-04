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

/** A path no rule maps (e.g. a route added later) stays admin-only until it is mapped. */
const UNMAPPED: readonly AreaKey[] = ['admin'];

/** `/` holds the donation receipt settings; the other pages belong to invoices. */
function settingsAreas(req: Request): readonly AreaKey[] {
  const segments = pathSegments(req);
  if (segments.length === 0) return ['donation-receipt'];
  if (segments.length === 1 && ['booking-import', 'direct-debit'].includes(segments[0])) {
    return ['invoice'];
  }
  return UNMAPPED;
}

const TEMPLATE_ACTIONS = ['download', 'preview', 'upload'];

/**
 * The list is open to every signed-in user; a single template (`/:type/:action`,
 * `/preview/:type`) belongs to the area of its document type.
 */
function templateAreas(req: Request): readonly AreaKey[] {
  const segments = pathSegments(req);
  if (segments.length === 0) return [];
  if (segments.length !== 2) return UNMAPPED;
  const [first, second] = segments;
  const type = (
    first === 'preview' ? second : TEMPLATE_ACTIONS.includes(second) ? first : ''
  ).toUpperCase();
  return isTemplateType(type) ? [templateArea(type)] : UNMAPPED;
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
  // Without this, an unknown /api path would fall through to the SPA's index.html in production.
  router.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  return router;
}
