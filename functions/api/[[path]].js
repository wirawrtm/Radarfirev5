// Cloudflare Pages Function for catch-all /api/[[path]]
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  // Always handle /api/local-db/* via standalone client-side local DB on Cloudflare
  // (using bundled /local_firestore_db.json + browser IndexedDB) instead of external servers or Firebase.
  if (url.pathname.startsWith("/api/local-db")) {
    return new Response(
      JSON.stringify({
        status: "static-client-db",
        mode: "cloudflare-static",
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        },
      },
    );
  }

  const rawBackend = env && env.BACKEND_URL ? String(env.BACKEND_URL).trim() : "";
  if (!rawBackend) {
    return new Response(
      JSON.stringify({
        status: "static-client-db",
        message: "Endpoint berjalan dalam mode lokal statis Cloudflare.",
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        },
      },
    );
  }

  const backendBase = rawBackend.replace(/\/+$/, "");
  const targetUrl = new URL(url.pathname + url.search, backendBase);

  const forwardHeaders = new Headers(request.headers);
  forwardHeaders.set("Host", targetUrl.host);
  forwardHeaders.delete("cf-connecting-ip");
  forwardHeaders.delete("cf-ipcountry");
  forwardHeaders.delete("cf-ray");
  forwardHeaders.delete("cf-visitor");

  const isGetOrHead = request.method === "GET" || request.method === "HEAD";
  const fetchOptions = {
    method: request.method,
    headers: forwardHeaders,
    redirect: "follow",
  };

  if (!isGetOrHead) {
    try {
      fetchOptions.body = await request.arrayBuffer();
    } catch {
      // ignore
    }
  }

  try {
    const backendResponse = await fetch(targetUrl.toString(), fetchOptions);
    const responseHeaders = new Headers(backendResponse.headers);
    responseHeaders.set("Access-Control-Allow-Origin", "*");
    responseHeaders.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    responseHeaders.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");

    return new Response(backendResponse.body, {
      status: backendResponse.status,
      statusText: backendResponse.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    return new Response(
      JSON.stringify({
        status: "error",
        message: "Gagal menghubungkan ke backend melalui Cloudflare Pages Function: " + (error?.message || error),
        target: targetUrl.toString(),
      }),
      {
        status: 502,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
        },
      },
    );
  }
}
