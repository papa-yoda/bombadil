import { NextRequest, NextResponse } from "next/server";

const backendUrl = process.env.BOOKS_API_URL || "http://localhost:8000";

async function proxy(request: NextRequest, { params }: { params: Promise<{ segments?: string[] }> }) {
  const { segments = [] } = await params;
  const { method } = request;
  const valid = (segments.length === 0 && ["GET", "PUT"].includes(method))
    || (segments.length === 1 && ["validate", "sync"].includes(segments[0]) && method === "POST");
  if (!valid) return NextResponse.json({ detail: "Markdown export settings action not found." }, { status: 404 });

  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.protocol + "//" + request.headers.get("host")) {
    return NextResponse.json({ detail: "Open Markdown export settings from Bombadil." }, { status: 403 });
  }
  try {
    const url = new URL(["/api/obsidian/settings", ...segments].join("/"), backendUrl);
    const response = await fetch(url, {
      method,
      body: method === "GET" ? undefined : await request.text(),
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      signal: request.signal,
    });
    return new NextResponse(response.body, {
      status: response.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ detail: "Could not reach Markdown export settings." }, { status: 502 });
  }
}

export { proxy as GET, proxy as PUT, proxy as POST };
