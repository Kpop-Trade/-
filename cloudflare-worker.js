/**
 * Minimal Worker entry for Cloudflare Workers Builds / wrangler preview.
 * App traffic is served by Firebase Hosting, not this Worker.
 */
export default {
  async fetch() {
    return new Response('ok', {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    })
  },
}
