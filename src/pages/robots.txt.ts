import type { APIRoute } from 'astro';

export const prerender = true;

const origin = (import.meta.env.PUBLIC_SITE_URL || 'https://engineering-portfolio.vercel.app').replace(/\/$/, '');

export const GET: APIRoute = () =>
  new Response(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/admin\nSitemap: ${origin}/sitemap.xml\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
