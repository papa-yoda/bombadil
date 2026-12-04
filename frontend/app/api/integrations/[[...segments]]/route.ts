import { NextRequest, NextResponse } from "next/server";

const backendUrl = process.env.BOOKS_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

async function proxy(
  request: NextRequest,
  { params }: { params: Promise<{ segments?: string[] }> },
) {
  const { segments = [] } = await params;
  const [integration, action] = segments;
  const knownIntegration = integration === "ebook-library";
  const ebookStorageAction = integration === "ebook-library" && (
    segments.length === 2 && (
      action === "storage" && (request.method === "GET" || request.method === "PUT")
      || action === "monitor" && request.method === "PUT"
      || ["import","review","retry"].includes(action) && request.method === "POST"
      || action === "status" && request.method === "GET"
      || ["import-preview", "import-candidates"].includes(action) && request.method === "GET"
    )
    || segments.length === 3 && action === "import" && /^\d+$/.test(segments[2]) && request.method === "POST"
  );
  const valid = ebookStorageAction || request.method === "GET" && segments.length === 0
    || knownIntegration && (
      request.method === "GET" && segments.length === 2 && ["folders", "browse", "find"].includes(action)
      || request.method === "POST" && segments.length === 2 && action === "check"
      || request.method === "PUT" && segments.length === 1
    );
  if (!valid) return NextResponse.json({ detail: "Integration action not found." }, { status: 404 });

  const origin = request.headers.get("origin");
  // The standalone server URL uses its container address behind Traefik.
  const publicOrigin = request.nextUrl.protocol + "//" + request.headers.get("host");
  if (origin && origin !== publicOrigin) {
    return NextResponse.json({ detail: "Open File Storage from Bombadil." }, { status: 403 });
  }

  const url = new URL("/api/integrations", backendUrl);
  if (segments.length) url.pathname += "/" + segments.join("/");
  url.search = request.nextUrl.search;
  try {
    const response = await fetch(url, {
      method: request.method,
      headers: { "Content-Type": "application/json" },
      body: request.method === "GET" ? undefined : await request.text(),
      cache: "no-store",
      signal: request.signal,
    });
    return new NextResponse(response.body, {
      status: response.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ detail: "Could not reach the integration settings service." }, { status: 502 });
  }
}

export { proxy as GET, proxy as POST, proxy as PUT };
