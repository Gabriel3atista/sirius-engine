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
      },
    });
  } catch {
    return Response.json({ detail: "Não foi possível conectar ao serviço de download. Tente novamente." }, { status: 502 });
  }
}
