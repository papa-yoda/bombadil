import { NextRequest, NextResponse } from "next/server";

const backendUrl = process.env.BOOKS_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

async function proxy(request: NextRequest, { params }: { params: Promise<{ segments?: string[] }> }) {
  const { segments = [] } = await params;
  const [action, id] = segments;
  const method = request.method;
  const checkPairing = segments.length === 2 && action === "pairing" && id === "check" && method === "POST";
  const pendingPairing = action === "pairing-requests" && (
    (segments.length === 1 && method === "GET")
    || (segments.length === 2 && /^[0-9a-f]{32}$/.test(id) && method === "POST")
  );
  const valid = checkPairing || pendingPairing || (segments.length === 0 && (method === "GET" || method === "PUT"))
    || (segments.length === 1 && action === "pairing" && method === "POST")
    || (segments.length === 2 && /^\d+$/.test(id)
      && ((action === "devices" && method === "DELETE") || (action === "deliveries" && method === "POST")));
  if (!valid) return NextResponse.json({ detail: "KOReader settings action not found." }, { status: 404 });

  const origin = request.headers.get("origin");
  // The standalone server URL uses its container address behind Traefik.
  const publicOrigin = request.nextUrl.protocol + "//" + request.headers.get("host");
  if (origin && origin !== publicOrigin) {
    return NextResponse.json({ detail: "Open KOReader settings from Bombadil." }, { status: 403 });
  }
  const path = ["/api/koreader/settings", ...segments].join("/");
  const body = method === "PUT" || action === "deliveries" || checkPairing ? await request.text() : undefined;
  try {
    const response = await fetch(new URL(path, backendUrl), {
      method,
      body,
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      signal: request.signal,
    });
    return new NextResponse(response.body, {
      status: response.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ detail: "Could not reach KOReader settings." }, { status: 502 });
  }
}

export { proxy as GET, proxy as PUT, proxy as POST, proxy as DELETE };
