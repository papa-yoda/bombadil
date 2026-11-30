import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL = process.env.BOOKS_API_URL || "http://localhost:8000";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ bookId: string }> }
) {
  const { bookId } = await params;
  const upload: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: { "Content-Type": request.headers.get("Content-Type") ?? "" },
    body: request.body,
    duplex: "half",
    signal: request.signal,
  };
  const res = await fetch(`${BACKEND_URL}/api/books/${bookId}/upload`, upload);

  return new NextResponse(res.body, {
    status: res.status,
    headers: { "Content-Type": res.headers.get("Content-Type") ?? "application/json" },
  });
}
