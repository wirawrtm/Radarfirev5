// Cloudflare Pages Function for /api
export async function onRequest(context) {
  const { request, env } = context;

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

  const rawBackend = env && env.BACKEND_URL ? String(env.BACKEND_URL).trim() : "";
  if (!rawBackend) {
    return new Response(
      JSON.stringify({
        status: "static-client-db",
        message: "Aplikasi berjalan dalam mode database lokal statis (tanpa Firebase atau backend eksternal).",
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

  const url = new URL(request.url);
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
