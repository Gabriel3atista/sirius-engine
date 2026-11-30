"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import ParticleField from "./ParticleField";

type DownloadState = "idle" | "loading" | "success" | "error";
type FormatsState = "idle" | "loading" | "ready" | "error";
type DownloadStage = "starting" | "downloading" | "preparing" | "sending";

const FALLBACK_HEIGHTS = [1080, 720, 480, 360];
const PROGRESS_MESSAGES: Record<DownloadStage, string> = {
  starting: "Iniciando download...",
  downloading: "Baixando...",
  preparing: "Preparando arquivo...",
  sending: "Enviando arquivo...",
};

function getDownloadStage(stage: string): DownloadStage {
  const normalized = stage.toLowerCase();
  if (normalized.includes("envian")) return "sending";
  if (normalized.includes("prepar")) return "preparing";
  if (normalized.includes("baix")) return "downloading";
  return "starting";
}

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
  const [outputFormat, setOutputFormat] = useState<"mp4" | "mp3">("mp4");
  const [audioQuality, setAudioQuality] = useState("192");
  const [state, setState] = useState<DownloadState>("idle");
  const [availableHeights, setAvailableHeights] = useState<number[]>([]);
  const [formatsState, setFormatsState] = useState<FormatsState>("idle");
  const [progress, setProgress] = useState(0);
  const [downloadStage, setDownloadStage] = useState<DownloadStage>("starting");
  const [particleState, setParticleState] = useState<DownloadState>("idle");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const resetTimer = useRef<number | null>(null);
  const settingsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => () => {
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setSettingsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSettingsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [settingsOpen]);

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
    setSettingsOpen(false);
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    resetTimer.current = null;
    setState("loading");
    setParticleState("loading");
    setProgress(0);
    setDownloadStage("starting");
    const downloadId = crypto.randomUUID();
    const progressController = new AbortController();

    const pollProgress = async () => {
      while (!progressController.signal.aborted) {
        try {
          const response = await fetch(`/api/download?id=${encodeURIComponent(downloadId)}`, {
            cache: "no-store",
            signal: progressController.signal,
          });
          if (response.ok) {
            const data = await response.json();
            if (typeof data.progress === "number") setProgress((current) => Math.max(current, data.progress));
            if (typeof data.stage === "string") setDownloadStage(getDownloadStage(data.stage));
          }
        } catch {
          if (progressController.signal.aborted) return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 350));
      }
    };
    void pollProgress();

    try {
      const response = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, quality, output_format: outputFormat, audio_quality: audioQuality, download_id: downloadId }),
      });
      progressController.abort();
      setDownloadStage("sending");

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.detail ?? "Não foi possível baixar o vídeo. Confira o link e tente novamente.");
      }

      const total = Number(response.headers.get("content-length")) || 0;
      const chunks: ArrayBuffer[] = [];
      let received = 0;
      const reader = response.body?.getReader();
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          chunks.push(new Uint8Array(value).buffer);
          if (total > 0) {
            setProgress(Math.min(99, 90 + Math.floor((received / total) * 10)));
          } else {
            setProgress(95);
          }
        }
      }
      setProgress(100);
      const blob = new Blob(chunks, { type: response.headers.get("content-type") ?? "video/mp4" });
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = getFilename(response.headers.get("content-disposition"));
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      setState("success");
      setParticleState("success");
      resetTimer.current = window.setTimeout(() => {
        setUrl("");
        setQuality("best");
        setOutputFormat("mp4");
        setAudioQuality("192");
        setAvailableHeights([]);
        setFormatsState("idle");
        setState("idle");
        setParticleState("idle");
        setProgress(0);
        setDownloadStage("starting");
        resetTimer.current = null;
      }, 2_400);
    } catch {
      progressController.abort();
      setState("error");
      setParticleState("error");
      setProgress(0);
      resetTimer.current = window.setTimeout(() => {
        setState("idle");
        setParticleState("idle");
        setDownloadStage("starting");
        setProgress(0);
        resetTimer.current = null;
      }, 2_400);
    }
  }

  const buttonMessage = state === "loading"
    ? PROGRESS_MESSAGES[downloadStage]
    : formatsState === "loading" ? "Identificando qualidades..."
      : state === "success" ? "Download completo"
        : state === "error" ? "Erro desconhecido"
          : outputFormat === "mp3" ? "Baixar áudio"
            : "Baixar vídeo";

  return (
    <main className="relative flex min-h-svh flex-col items-center justify-center bg-neutral-950 bg-[radial-gradient(#242424_0.7px,transparent_0.7px)] bg-[size:22px_22px] px-6 py-8 font-sans text-neutral-100 antialiased">
      <ParticleField url={url} downloadState={particleState} progress={progress} />
      <section className="relative z-10 mt-0 w-full max-w-[440px]" aria-label="Baixar vídeo">
        <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
          <div className="relative" ref={settingsRef}>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <svg className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-neutral-500" aria-hidden="true" viewBox="0 0 24 24" fill="none">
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
                  className="h-12 w-full rounded-[14px] bg-neutral-900 py-0 pl-12 pr-3.5 text-sm text-neutral-100 outline-none transition-colors duration-150 placeholder:text-neutral-500 focus:bg-neutral-800"
                />
              </div>
              <button
                type="button"
                aria-label="Configurações do download"
                aria-haspopup="dialog"
                aria-expanded={settingsOpen}
                aria-controls="download-settings"
                onClick={() => setSettingsOpen((open) => !open)}
                className="flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-[14px] bg-neutral-900 text-neutral-400 outline-none transition-colors duration-150 hover:bg-neutral-800 hover:text-neutral-100 focus-visible:ring-2 focus-visible:ring-white/30"
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M4 7h9m4 0h3M4 17h3m4 0h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  <circle cx="15" cy="7" r="2" stroke="currentColor" strokeWidth="1.6" />
                  <circle cx="9" cy="17" r="2" stroke="currentColor" strokeWidth="1.6" />
                </svg>
              </button>
            </div>

            {settingsOpen && (
              <div id="download-settings" role="dialog" aria-label="Configurações do download" className="absolute right-0 top-full z-30 mt-3 w-full rounded-2xl border border-white/10 bg-neutral-900 p-4 shadow-2xl shadow-black/50">
                <h2 className="mb-4 text-sm font-medium text-neutral-100">Configurações do download</h2>
                <div className="space-y-4">
                  <label htmlFor="output-format" className="flex items-center justify-between gap-4 text-sm">
                    <span className="shrink-0 text-neutral-400">Formato</span>
                    <select
                      id="output-format"
                      value={outputFormat}
                      onChange={(event) => setOutputFormat(event.target.value as "mp4" | "mp3")}
                      className="h-10 min-w-0 w-48 cursor-pointer rounded-xl bg-neutral-800 px-3 text-sm text-neutral-100 outline-none focus:ring-2 focus:ring-white/15"
                    >
                      <option value="mp4">Vídeo (MP4)</option>
                      <option value="mp3">Áudio (MP3)</option>
                    </select>
                  </label>

                  {outputFormat === "mp4" ? (
                    <label htmlFor="quality" className="flex items-center justify-between gap-4 text-sm">
                      <span className="shrink-0 text-neutral-400">Qualidade</span>
                      <select
                        id="quality"
                        name="quality"
                        value={quality}
                        onChange={(event) => setQuality(event.target.value)}
                        className="h-10 min-w-0 w-48 cursor-pointer rounded-xl bg-neutral-800 px-3 text-sm text-neutral-100 outline-none focus:ring-2 focus:ring-white/15"
                      >
                        {(formatsState === "ready" && availableHeights.length > 0 ? availableHeights : FALLBACK_HEIGHTS).map((height) => (
                          <option key={height} value={`${height}p`}>{getQualityLabel(height)}</option>
                        ))}
                        <option value="best">Melhor disponível</option>
                      </select>
                    </label>
                  ) : (
                    <label htmlFor="audio-quality" className="flex items-center justify-between gap-4 text-sm">
                      <span className="shrink-0 text-neutral-400">Qualidade do áudio</span>
                      <select
                        id="audio-quality"
                        value={audioQuality}
                        onChange={(event) => setAudioQuality(event.target.value)}
                        className="h-10 min-w-0 w-48 cursor-pointer rounded-xl bg-neutral-800 px-3 text-sm text-neutral-100 outline-none focus:ring-2 focus:ring-white/15"
                      >
                        <option value="320">320 kbps</option>
                        <option value="256">256 kbps</option>
                        <option value="192">192 kbps</option>
                        <option value="128">128 kbps</option>
                      </select>
                    </label>
                  )}
                </div>
              </div>
            )}
          </div>
          <motion.button
            className="relative flex h-12 cursor-pointer items-center justify-center overflow-hidden rounded-[14px] border-0 font-medium text-white shadow-lg shadow-black/40 transition-[transform,box-shadow,opacity] duration-150 hover:shadow-xl active:translate-y-0 focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-white/55 disabled:cursor-wait disabled:opacity-75"
            type="submit"
            disabled={state === "loading" || formatsState === "loading"}
            animate={{ backgroundColor: state === "success" ? "#166534" : state === "error" ? "#7f1d1d" : "#262626" }}
            whileHover={state !== "idle" ? undefined : { backgroundColor: "#404040" }}
            transition={{ backgroundColor: { duration: 0.24, ease: "easeOut" } }}
          >
            <motion.span
              className="pointer-events-none absolute inset-0 origin-left bg-white/10"
              initial={false}
              animate={{ scaleX: state === "loading" ? progress / 100 : state === "success" ? 1 : 0 }}
              transition={{ duration: 0.22, ease: "linear" }}
              aria-hidden="true"
            />
            <span className="relative z-10 flex items-center justify-center" role="status" aria-live="polite" aria-atomic="true">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={buttonMessage}
                  className="block text-sm"
                  initial={{ opacity: 0, filter: "blur(5px)", y: 4 }}
                  animate={{ opacity: 1, filter: "blur(0px)", y: 0 }}
                  exit={{ opacity: 0, filter: "blur(4px)", y: -2 }}
                  transition={{ duration: 0.22, ease: "easeOut" }}
                >
                  {buttonMessage}
                </motion.span>
              </AnimatePresence>
            </span>
          </motion.button>
        </form>

      </section>

    </main>
  );
}
