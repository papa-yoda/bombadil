import { NextRequest, NextResponse } from "next/server";

const backendUrl = process.env.BOOKS_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const actions = new Map([
  ["settings", ["GET", "PUT"]],
  ["status", ["GET"]],
  ["providers", ["POST"]],
  ["provider-models", ["POST"]],
  ["provider-capabilities", ["POST"]],
  ["test-provider", ["POST"]],
  ["remove-provider", ["POST"]],
  ["lookup", ["POST"]],
  ["similar", ["POST"]],
  ["import-recommendation", ["POST"]],
]);

async function proxy(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (!actions.get(action)?.includes(request.method)) {
    return NextResponse.json({ detail: "AI Integration action not found." }, { status: 404 });
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== "null") {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return NextResponse.json({ detail: "Invalid origin." }, { status: 403 });
    }
    if (originHost !== request.headers.get("host")) {
      return NextResponse.json({ detail: "Open AI Integration from Bombadil." }, { status: 403 });
    }
  } else if (origin === "null") {
    return NextResponse.json({ detail: "Open AI Integration from Bombadil." }, { status: 403 });
  }

  try {
    const res = await fetch(`${backendUrl}/api/ai/${action}`, {
      method: request.method,
      headers: { "Content-Type": "application/json" },
      body: request.method === "GET" ? undefined : await request.text(),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(["lookup", "similar", "test-provider"].includes(action) ? 200_000 : 20_000)]),
      cache: "no-store",
    });

    return new NextResponse(res.body, {
      status: res.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ detail: "Could not reach AI Integration." }, { status: 502 });
  }
}

export { proxy as GET, proxy as POST, proxy as PUT };
