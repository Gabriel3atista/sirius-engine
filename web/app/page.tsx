"use client";

import { FormEvent, useEffect, useState } from "react";
import ParticleField from "./ParticleField";

type DownloadState = "idle" | "loading" | "success" | "error";
type FormatsState = "idle" | "loading" | "ready" | "error";

const FALLBACK_HEIGHTS = [1080, 720, 480, 360];

function getQualityLabel(height: number) {
  const names: Record<number, string> = {
    4320: "8K",
    2160: "4K UHD",
    1440: "QHD",
    1080: "Full HD",
    720: "HD",
    480: "SD",
    360: "Econômica",
  };
  return names[height] ? `${height}p — ${names[height]}` : `${height}p`;
}

function getFilename(disposition: string | null) {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) return decodeURIComponent(encoded);
  return disposition?.match(/filename="?([^";]+)"?/i)?.[1] ?? "video.mp4";
}

export default function Home() {
  const [url, setUrl] = useState("");
  const [quality, setQuality] = useState("best");
  const [state, setState] = useState<DownloadState>("idle");
  const [message, setMessage] = useState("");
  const [availableHeights, setAvailableHeights] = useState<number[]>([]);
  const [formatsState, setFormatsState] = useState<FormatsState>("idle");

  useEffect(() => {
    const videoUrl = url.trim();
    setAvailableHeights([]);
    setFormatsState("idle");
    setQuality("best");
    if (!videoUrl) {
      return;
    }

    try {
      const parsed = new URL(videoUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
    } catch {
      return;
    }

    setFormatsState("loading");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 60_000);
    const debounce = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/formats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: videoUrl }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.detail ?? "Não foi possível identificar as qualidades.");
        setAvailableHeights(Array.isArray(data?.heights) ? data.heights : []);
        setFormatsState("ready");
      } catch {
        if (!controller.signal.aborted) {
          setAvailableHeights([]);
          setFormatsState("error");
        }
      }
    }, 650);

    return () => {
      window.clearTimeout(debounce);
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [url]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState("loading");
    setMessage("Preparando seu vídeo… isso pode levar alguns minutos.");

    try {
      const response = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, quality }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.detail ?? "Não foi possível baixar o vídeo. Confira o link e tente novamente.");
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = getFilename(response.headers.get("content-disposition"));
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      setState("success");
      setMessage("Pronto. Seu download começou.");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Algo deu errado. Tente novamente.");
    }
  }

  return (
    <main className="page-shell">
      <section className="download-card" aria-label="Baixar vídeo">
        <ParticleField url={url} />
        <form className="download-form" onSubmit={handleSubmit}>
          <div className="url-field">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
              <path d="M10.5 13.5a4.25 4.25 0 0 0 6.01 0l3-3a4.25 4.25 0 0 0-6.01-6.01l-1.72 1.72" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M13.5 10.5a4.25 4.25 0 0 0-6.01 0l-3 3a4.25 4.25 0 0 0 6.01 6.01l1.72-1.72" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            <input
              id="video-url"
              type="url"
              name="url"
              placeholder="Link do YouTube ou TikTok"
              aria-label="Link do vídeo"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              autoComplete="url"
              required
            />
          </div>

          <div className="select-wrap">
            <select id="quality" name="quality" aria-label="Qualidade do vídeo" value={quality} onChange={(event) => setQuality(event.target.value)}>
              {(formatsState === "ready" && availableHeights.length > 0 ? availableHeights : FALLBACK_HEIGHTS).map((height) => (
                <option key={height} value={`${height}p`}>{getQualityLabel(height)}</option>
              ))}
              <option value="best">Melhor disponível</option>
            </select>
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </div>
          {formatsState === "loading" && <p className="quality-hint" role="status">Detectando qualidades disponíveis…</p>}
          {formatsState === "error" && <p className="quality-hint" role="status">Não foi possível listar as qualidades. “Melhor disponível” continua funcionando.</p>}

          <button className="download-button" type="submit" disabled={state === "loading"}>
            {state === "loading" ? (
              <><span className="spinner" aria-hidden="true" />Preparando download</>
            ) : (
              <>Baixar vídeo</>
            )}
          </button>
        </form>

        <p className={`status status-${state}`} aria-live="polite">
          {state === "idle" ? <><span className="lock-icon" aria-hidden="true">⌑</span> Seus downloads ficam só com você.</> : message}
        </p>
      </section>

    </main>
  );
}
