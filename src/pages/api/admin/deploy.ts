import type { APIRoute } from 'astro';
import { getAdminSession, isSameOrigin } from '../../../lib/admin/auth';
import { createCmsClient, triggerCmsDeployment, writeCmsActivity } from '../../../lib/cms/server';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' },
  });

/** Rebuilds the public site from what is currently published. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request, new URL(request.url).origin)) return json({ error: 'Request origin could not be verified.' }, 403);
  const session = await getAdminSession(request, cookies);
  if (!session.ok) return json({ error: 'Admin authorization is required.' }, session.status);
  const client = createCmsClient();
  if (!client) return json({ error: 'CMS database access is not configured.' }, 503);
  if (!import.meta.env.VERCEL_DEPLOY_HOOK_URL) return json({ error: 'Set VERCEL_DEPLOY_HOOK_URL in Vercel to rebuild from here.' }, 503);
  if (!await triggerCmsDeployment()) return json({ error: 'Vercel did not accept the rebuild. Check that the deploy hook still exists.' }, 502);
  await writeCmsActivity(client, { actorId: session.user.id, action: 'rebuilt_site' });
  return json({ started: true });
};
