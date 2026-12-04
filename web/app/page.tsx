"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Button } from "@ui-sdk/react/button";
import { GlassLayer, GlassSwap } from "@/components/liquid-glass/glass-layer";
import { GlassPopover, GlassPopoverContent, GlassPopoverTitle, GlassPopoverTrigger } from "@/components/liquid-glass/glass-popover";
import { GlassSelect } from "@/components/liquid-glass/glass-select";
import { GlassTabs } from "@/components/liquid-glass/glass-tabs";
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

  useEffect(() => () => {
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
  }, []);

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

  const qualityOptions = [
    ...(formatsState === "ready" && availableHeights.length > 0 ? availableHeights : FALLBACK_HEIGHTS).map((height) => ({
      value: `${height}p`,
      label: getQualityLabel(height),
    })),
    { value: "best", label: "Melhor disponível" },
  ];

  const audioQualityOptions = [
    { value: "320", label: "320 kbps" },
    { value: "256", label: "256 kbps" },
    { value: "192", label: "192 kbps" },
    { value: "128", label: "128 kbps" },
  ];

  const submitMaterial = state === "success" || state === "error" ? "tinted" : "clear";
  const submitToneClass =
    state === "success"
      ? "bg-emerald-600 text-white"
      : state === "error"
        ? "bg-red-700 text-white"
        : "border border-white/15 bg-white/10 text-white backdrop-blur-md data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900";

  return (
    <main className="relative flex min-h-svh flex-col items-center justify-center night-sky px-6 py-8 font-sans text-neutral-100 antialiased">
      <ParticleField url={url} downloadState={particleState} progress={progress} />
      <section className="relative z-10 mt-0 w-full max-w-[440px]" aria-label="Baixar vídeo">
        <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
          <div className="flex items-center gap-2.5">
            <div
              data-glass-host=""
              className="relative flex h-12 min-w-0 flex-1 items-center rounded-full border border-white/15 bg-white/10 text-white shadow-sm backdrop-blur-md transition-[box-shadow] duration-150 focus-within:ring-2 focus-within:ring-white/35 data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900"
            >
              <GlassLayer material="clear" swell={false} pull={false} blur={2.5} tint={0.28} />
              <svg className="pointer-events-none relative z-10 ml-4 h-5 w-5 shrink-0 text-white/55" aria-hidden="true" viewBox="0 0 24 24" fill="none">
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
                className="relative z-10 h-full min-w-0 flex-1 bg-transparent pl-2.5 pr-4 text-sm text-inherit outline-none placeholder:text-white/45"
              />
            </div>

            <GlassPopover open={settingsOpen} onOpenChange={setSettingsOpen} from="top">
              <GlassPopoverTrigger
                type="button"
                aria-label="Configurações do download"
                className="h-12 w-12 !px-0 [&_svg]:size-5"
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M4 7h9m4 0h3M4 17h3m4 0h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  <circle cx="15" cy="7" r="2" stroke="currentColor" strokeWidth="1.6" />
                  <circle cx="9" cy="17" r="2" stroke="currentColor" strokeWidth="1.6" />
                </svg>
              </GlassPopoverTrigger>

              <GlassPopoverContent
                id="download-settings"
                aria-label="Configurações do download"
                over="edge"
                side="bottom"
                align="end"
                className="w-[min(calc(100vw-3rem),340px)]"
              >
                <GlassPopoverTitle className="text-sm font-semibold">Configurações do download</GlassPopoverTitle>
                <div className="flex flex-col gap-4">
                  <div className="flex flex-col gap-2">
                    <span className="px-1 text-xs font-medium text-white/65">Formato</span>
                    <GlassTabs
                      aria-label="Formato"
                      size="md"
                      value={outputFormat}
                      onValueChange={setOutputFormat}
                      className="w-full justify-between"
                      options={[
                        { value: "mp4", label: "Vídeo (MP4)" },
                        { value: "mp3", label: "Áudio (MP3)" },
                      ]}
                    />
                  </div>

                  {outputFormat === "mp4" ? (
                    <GlassSelect
                      label="Qualidade"
                      name="quality"
                      value={quality}
                      onValueChange={(next) => {
                        if (next) setQuality(next);
                      }}
                      options={qualityOptions}
                      className="w-full"
                    />
                  ) : (
                    <GlassSelect
                      label="Qualidade do áudio"
                      name="audio-quality"
                      value={audioQuality}
                      onValueChange={(next) => {
                        if (next) setAudioQuality(next);
                      }}
                      options={audioQualityOptions}
                      className="w-full"
                    />
                  )}
                </div>
              </GlassPopoverContent>
            </GlassPopover>
          </div>

          <Button
            data-glass-host=""
            type="submit"
            aria-label={buttonMessage}
            disabled={state === "loading" || formatsState === "loading"}
            className={`relative inline-flex h-12 w-full cursor-pointer items-center justify-center rounded-full text-sm font-semibold whitespace-nowrap select-none outline-none focus-visible:ring-2 focus-visible:ring-white/45 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-950 disabled:cursor-wait disabled:opacity-75 ${submitToneClass}`}
          >
            <GlassLayer material={submitMaterial} pull />
            <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]" aria-hidden="true">
              <motion.span
                className="block h-full w-full origin-left bg-white/15"
                initial={false}
                animate={{ scaleX: state === "loading" ? progress / 100 : state === "success" ? 1 : 0 }}
                transition={{ duration: 0.22, ease: "linear" }}
              />
            </span>
            <span className="relative z-10 flex items-center justify-center" role="status" aria-live="polite" aria-atomic="true">
              <GlassSwap>{buttonMessage}</GlassSwap>
            </span>
          </Button>
        </form>
      </section>
    </main>
  );
}
