import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const apiUrl = process.env.API_URL ?? "http://localhost:8000";

  try {
    const response = await fetch(`${apiUrl}/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: await request.text(),
      signal: AbortSignal.timeout(300_000),
    });

    if (!response.ok) {
      return new Response(await response.text(), {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type": response.headers.get("content-type") ?? "application/octet-stream",
        "Content-Disposition": response.headers.get("content-disposition") ?? 'attachment; filename="video.mp4"',
        ...(response.headers.has("content-length") ? { "Content-Length": response.headers.get("content-length")! } : {}),
      },
    });
  } catch {
    return Response.json({ detail: "Não foi possível conectar ao serviço de download. Tente novamente." }, { status: 502 });
  }
}

export async function GET(request: NextRequest) {
  const apiUrl = process.env.API_URL ?? "http://localhost:8000";
  const downloadId = request.nextUrl.searchParams.get("id");
  if (!downloadId) return Response.json({ detail: "Download não encontrado." }, { status: 400 });

  try {
    const response = await fetch(`${apiUrl}/download-progress/${encodeURIComponent(downloadId)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    return new Response(await response.text(), {
      status: response.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ detail: "Não foi possível consultar o progresso." }, { status: 502 });
  }
}
