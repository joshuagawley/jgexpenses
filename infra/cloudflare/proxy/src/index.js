// Forwards the public custom domain to the Cloud Run service. Cloud Run domain
// mappings are unavailable in europe-west2, so Cloudflare fronts the run.app URL.
export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);
    const upstream = new URL(incoming.pathname + incoming.search, env.UPSTREAM_ORIGIN);

    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.set("x-forwarded-host", incoming.host);
    headers.set("x-forwarded-proto", "https");

    return fetch(upstream, {
      method: request.method,
      headers,
      body: request.body,
      redirect: "manual",
    });
  },
};
