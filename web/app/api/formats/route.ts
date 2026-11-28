import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const apiUrl = process.env.API_URL ?? "http://localhost:8000";

  try {
    const response = await fetch(`${apiUrl}/formats`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: await request.text(),
      signal: AbortSignal.timeout(60_000),
    });

    return new Response(await response.text(), {
      status: response.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch {
    return Response.json({ detail: "Não foi possível identificar as qualidades deste vídeo." }, { status: 502 });
  }
}
