"use client";

import { useEffect, useRef } from "react";

function platformFor(input: string): "youtube" | "tiktok" | null {
  try {
    const host = new URL(input.trim()).hostname.toLowerCase();
    if (/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(host)) return "youtube";
    if (/(^|\.)tiktok\.com$/.test(host)) return "tiktok";
  } catch { /* An incomplete link leaves the eye visible. */ }
  return null;
}

const platformShapes = {
  youtube: "M3 4.5 Q12 3.5 21 4.5 Q24 5 24 12 Q24 19 21 19.5 Q12 20.5 3 19.5 Q0 19 0 12 Q0 5 3 4.5 Z M10 8.5 L16 12 L10 15.5 Z",
  tiktok: "M12.5 0h4c.3 3.4 2.6 5.6 5.9 6v4c-2.2-.1-4.2-.8-6-2v8.6a7.4 7.4 0 1 1-6.2-7.3v4.2a3.3 3.3 0 1 0 2.3 3.1Z",
};

type Point = { x: number; y: number };
type EyePoint = Point & { region: "sclera" | "lid" | "iris"; flow?: number; lane?: number };
type Particle = { x: number; y: number; startX: number; startY: number; homeX: number; homeY: number; phase: number; speed: number; size: number; glow: number; hue: number; spatialColor: boolean; twinkleSpeed: number; twinkleAmount: number; arrivalDelay: number; opacityDelay: number; opacityDuration: number; curveX: number; curveY: number; opacity: number };

const FORMATION_DURATION_SECONDS = 4.5;
const FORMATION_STAGGER_SECONDS = 1.8;
const FORMATION_CURVE_SPREAD = .11;
const LOGO_TRANSITION_SPEED = 1.8;
const EYE_MOTION_RESPONSE = 6;
const BLINK_RESPONSE = 28;

function randomCloudCoordinate(center: number, spread: number) {
  const normal = Math.sqrt(-2 * Math.log(Math.max(Math.random(), 0.0001))) * Math.cos(Math.random() * Math.PI * 2);
  return Math.max(0.04, Math.min(0.96, center + normal * spread));
}

export default function ParticleField({ url }: { url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const platform = platformFor(url);
  const active = useRef(platform);
  const platformTransitionAt = useRef(0);
  const refresh = useRef<() => void>(() => {});
  useEffect(() => {
    if (active.current !== platform) platformTransitionAt.current = performance.now();
    active.current = platform;
    refresh.current();
  }, [platform]);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d");
    if (!ctx) return;

    function sample(path: string) {
      const shape = new Path2D(path);
      const points: Point[] = [];
      for (let row = 0; row < 40; row++) {
        for (let col = 0; col < 40; col++) {
          const x = (col + (row % 2) / 2) * .6;
          const y = row * .6;
          if (ctx!.isPointInPath(shape, x, y, "evenodd")) points.push({ x, y });
        }
      }
      return points;
    }

    const eyeBoundary = new Path2D("M-62 0 C-42-34 42-34 62 0 C42 34-42 34-62 0Z");
    function makeEye(): EyePoint[] {
      const points: EyePoint[] = [];
      while (points.length < 360) {
        const x = Math.random() * 124 - 62;
        const y = Math.random() * 68 - 34;
        if (ctx!.isPointInPath(eyeBoundary, x, y)) points.push({ x, y, region: "sclera" });
      }

      // Irregular dotted eyelids make the overall almond silhouette readable.
      for (let i = 0; i < 170; i++) {
        const x = Math.random() * 124 - 62;
        const edge = 29 * Math.sin(((x + 62) / 124) * Math.PI);
        const offset = Math.random() * .004;
        points.push(
          { x, y: -edge, region: "lid", flow: (i / 170 + offset) * .5, lane: (Math.random() - .5) * 3 },
          { x: x + (Math.random() - .5) * .5, y: edge, region: "lid", flow: .5 + ((169 - i) / 170 + offset) * .5, lane: (Math.random() - .5) * 3 },
        );
      }

      // Build the iris from broken, uneven rings and short radial flecks.
      for (let i = 0; i < 250; i++) {
        const angle = Math.random() * Math.PI * 2;
        const radius = 17 + Math.random() * 4;
        points.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, region: "iris" });
      }
      for (let i = 0; i < 90; i++) {
        const angle = Math.random() * Math.PI * 2;
        const radius = 7.4 + (Math.random() - .5) * .9;
        points.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, region: "iris" });
      }
      for (let i = 0; i < 44; i++) {
        const angle = Math.random() * Math.PI * 2;
        const inner = 9 + Math.random() * 4;
        const outer = 14 + Math.random() * 3;
        points.push({ x: Math.cos(angle) * inner, y: Math.sin(angle) * inner, region: "iris" });
        points.push({ x: Math.cos(angle) * outer, y: Math.sin(angle) * outer, region: "iris" });
      }
      return points;
    }

    const eye = makeEye();
    const targets = {
      youtube: sample(platformShapes.youtube),
      tiktok: sample(platformShapes.tiktok),
      eye,
    };
    const count = Math.max(eye.length, targets.youtube.length, targets.tiktok.length);
    const particles: Particle[] = Array.from({ length: count }, () => {
      const startX = .02 + Math.random() * .96;
      const startY = .02 + Math.random() * .96;
      return {
        x: startX,
        y: startY,
        startX,
        startY,
        homeX: randomCloudCoordinate(.5, .2),
        homeY: randomCloudCoordinate(.5, .25),
        phase: Math.random() * Math.PI * 2,
        speed: .2 + Math.random() * .35,
        size: .5 + Math.random(),
        glow: 2 + Math.random() * 4,
        hue: Math.random() < .18 ? 35 + Math.random() * 22 : 185 + Math.random() * 95,
        spatialColor: Math.random() < .38,
        twinkleSpeed: .7 + Math.random() * 3.8,
        twinkleAmount: .15 + Math.random() * .7,
        arrivalDelay: Math.random() * FORMATION_STAGGER_SECONDS,
        opacityDelay: Math.random() * 3.6,
        opacityDuration: .8 + Math.random() * 1.2,
        curveX: (Math.random() - .5) * FORMATION_CURVE_SPREAD,
        curveY: (Math.random() - .5) * FORMATION_CURVE_SPREAD,
        opacity: 0,
      };
    });
    const formationStartedAt = performance.now();

    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let previous = 0;
    let blinkStarted = 0;
    const blinkInterval = () => 8000 + Math.random() * 10000;
    let gazeX = 0, gazeY = 0, aimX = 0, aimY = 0;
    let nextLook = performance.now() + 1300;
    let nextBlinkAt = performance.now() + blinkInterval();

    function draw(now: number) {
      const dt = Math.min(.05, (now - previous) / 1000);
      previous = now;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;

      const ratio = Math.min(devicePixelRatio, 2);
      if (el.width !== Math.round(w * ratio) || el.height !== Math.round(h * ratio)) {
        el.width = Math.round(w * ratio);
        el.height = Math.round(h * ratio);
      }
      ctx!.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx!.clearRect(0, 0, w, h);
      ctx!.fillStyle = "#f2f2f2";

      const current = active.current;
      const points = current ? targets[current] : eye;
      const eyeScale = Math.min(w / 140, h / 96, 2.7) * .8;
      const platformScale = Math.min(w / 32, 138 / 28);
      const eyeBlend = motion.matches ? 1 : 1 - Math.exp(-dt * EYE_MOTION_RESPONSE);
      const transitioning = Boolean(current) || now - platformTransitionAt.current < 2200;
      const blend = motion.matches ? 1 : 1 - Math.exp(-dt * (transitioning ? LOGO_TRANSITION_SPEED : EYE_MOTION_RESPONSE));
      const scale = current ? platformScale : eyeScale;

      let blink = 0;
      if (!current && !motion.matches) {
        if (now >= nextLook) {
          const angle = Math.random() * Math.PI * 2;
          const reach = Math.random() < .25 ? .05 : .35 + Math.random() * .65;
          aimX = 26 * reach * Math.cos(angle);
          aimY = 12 * reach * Math.sin(angle);
          nextLook = now + 850 + Math.random() * 2500;
        }
        const follow = 1 - Math.exp(-dt * 34);
        gazeX += (aimX - gazeX) * follow;
        gazeY += (aimY - gazeY) * follow;
        if (!blinkStarted && now >= nextBlinkAt) {
          blinkStarted = now;
          nextBlinkAt = now + blinkInterval();
        }
        if (blinkStarted) {
          const elapsed = now - blinkStarted;
          const close = 105;
          const hold = 35;
          const open = 150;
          if (elapsed < close) {
            const progress = elapsed / close;
            blink = progress * progress * (3 - 2 * progress);
          } else if (elapsed < close + hold) {
            blink = 1;
          } else if (elapsed < close + hold + open) {
            const progress = (elapsed - close - hold) / open;
            blink = 1 - progress * progress * (3 - 2 * progress);
          } else {
            blinkStarted = 0;
          }
        }
      }

      // The iris lies in a plane perpendicular to the gaze, 34 units from
      // the globe's center. Project its rotated basis onto the canvas.
      const normalX = gazeX / 34;
      const normalY = gazeY / 34;
      const normalZ = Math.sqrt(Math.max(0, 1 - normalX ** 2 - normalY ** 2));
      const tiltFactor = 1 / (1 + normalZ);
      particles.forEach((particle, index) => {
        const target = points[index];
        const t = now * .001 * particle.speed + particle.phase;
        let localX = target?.x ?? 0;
        let localY = target?.y ?? 0;
        const region = target && !current && "region" in target ? target.region : null;
        let lidSide: "upper" | "lower" | null = null;
        let visible = Boolean(target);
        if (region === "lid" && target && "flow" in target && typeof target.flow === "number") {
          const flow = (target.flow + now * .000012 * (.8 + particle.speed)) % 1;
          if (flow < .5) {
            lidSide = "upper";
            localX = -62 + flow * 248;
            const lidEdge = 29 * Math.sin(((localX + 62) / 124) * Math.PI);
            const lane = ("lane" in target && typeof target.lane === "number" ? target.lane : 0) * Math.min(1, lidEdge / 8) * (1 - blink);
            localY = -lidEdge + blink * lidEdge * 1.76 + lane;
          } else {
            lidSide = "lower";
            localX = 62 - (flow - .5) * 248;
            const lidEdge = 29 * Math.sin(((localX + 62) / 124) * Math.PI);
            const lane = ("lane" in target && typeof target.lane === "number" ? target.lane : 0) * Math.min(1, lidEdge / 8) * (1 - blink);
            localY = lidEdge - blink * lidEdge * .24 - lane;
          }
        }
        if (region === "sclera") {
          const driftX = .42 * (Math.sin(t * .73 + particle.phase * 1.7) + .35 * Math.sin(t * 1.31 + particle.phase * 2.9));
          const driftY = .42 * (Math.sin(t * .61 + particle.phase * 2.3) + .35 * Math.sin(t * 1.17 + particle.phase * 1.3));
          if (ctx!.isPointInPath(eyeBoundary, localX + driftX, localY + driftY)) {
            localX += driftX;
            localY += driftY;
          }
        }
        // Apply gaze and lid motion after the morph, directly in eye coordinates.
        let offsetX = 0, offsetY = 0;
        if (region === "iris") {
          const tilt = (normalX * localX + normalY * localY) * tiltFactor;
          offsetX = gazeX - normalX * tilt;
          offsetY = gazeY - normalY * tilt;
        }
        if (region === "sclera" || region === "iris") {
          if (region === "sclera") {
            // Invert the same projection to mask the sclera under the tilted iris.
            const dx = localX - gazeX, dy = localY - gazeY;
            const depth = (normalX * dx + normalY * dy) / normalZ;
            if (dx * dx + dy * dy + depth * depth < 21 * 21) visible = false;
          }
        }
        const targetX = target ? localX - (current ? 12 : 0) : 0;
        const targetY = target ? localY - (current ? 12 : 0) : 0;
        const x = target
          ? .5 + targetX * scale / w
          : .08 + .84 * particle.homeX + .03 * Math.sin(t);
        const y = target
          ? .5 + targetY * scale / h
          : .1 + .8 * particle.homeY + .03 * Math.cos(t);

        const formationProgress = Math.min(1, Math.max(0,
          (now - formationStartedAt) / 1000 - particle.arrivalDelay
        ) / FORMATION_DURATION_SECONDS);
        const easedFormation = 1 - Math.pow(1 - formationProgress, 3);
        if (formationProgress < 1) {
          const arc = Math.sin(Math.PI * easedFormation);
          particle.x = particle.startX + (x - particle.startX) * easedFormation + particle.curveX * arc;
          particle.y = particle.startY + (y - particle.startY) * easedFormation + particle.curveY * arc;
        } else {
          const particleBlend = region === "lid" && !current && blink > 0
            ? 1 - Math.exp(-dt * BLINK_RESPONSE)
            : current || transitioning ? blend : eyeBlend;
          particle.x += (x - particle.x) * particleBlend;
          particle.y += (y - particle.y) * particleBlend;
        }
        if ((region === "sclera" || region === "iris") && blink > 0) {
          const renderedX = ((particle.x - .5) * w / scale) + offsetX;
          const renderedY = ((particle.y - .5) * h / scale) + offsetY;
          const lidEdge = 29 * Math.sin((Math.max(-62, Math.min(62, renderedX)) + 62) * Math.PI / 124);
          const lidBand = Math.min(1, lidEdge / 8) * 1.5 * (1 - blink);
          const upperLid = -lidEdge + blink * lidEdge * 1.76 - lidBand;
          const lowerLid = lidEdge - blink * lidEdge * .24 + lidBand;
          visible = visible && blink < 1 && renderedY >= upperLid && renderedY <= lowerLid;
        }
        if (region === "lid" && lidSide && blink > 0) {
          const renderedX = ((particle.x - .5) * w / scale);
          const renderedY = ((particle.y - .5) * h / scale);
          const lidEdge = 29 * Math.sin((Math.max(-62, Math.min(62, renderedX)) + 62) * Math.PI / 124);
          const laneWidth = Math.min(1, lidEdge / 8) * (1.5 * (1 - blink) + .25);
          const lidY = lidSide === "upper"
            ? -lidEdge + blink * lidEdge * 1.76
            : lidEdge - blink * lidEdge * .24;
          visible = Math.abs(renderedY - lidY) <= laneWidth;
        }
        const opacityProgress = motion.matches ? 1 : Math.min(1, Math.max(0,
          ((now - formationStartedAt) / 1000 - particle.opacityDelay) / particle.opacityDuration
        ));
        const easedOpacity = opacityProgress * opacityProgress * (3 - 2 * opacityProgress);
        if (formationProgress < 1) {
          particle.opacity = (target ? .95 : .15) * easedOpacity;
        } else {
          const opacityBlend = current || transitioning ? blend : eyeBlend;
          particle.opacity += ((target ? .95 : .15) - particle.opacity) * opacityBlend;
        }
        if (target && !visible) return;
        let light = 1;
        if (region === "sclera" || region === "iris") {
          const nx = (localX + offsetX) / 62;
          const ny = (localY + offsetY) / 62;
          const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
          light = .42 + .58 * Math.max(0, -.4 * nx - .45 * ny + .8 * nz);
        }
        const twinkle = .5 + .5 * Math.sin(now * .001 * particle.twinkleSpeed + particle.phase);
        const twinkleAlpha = 1 - particle.twinkleAmount * .72 + twinkle * particle.twinkleAmount * .72;
        const screenX = particle.x * w + offsetX * scale;
        const screenY = particle.y * h + offsetY * scale;
        const positionHue = 190 + Math.min(1, Math.max(0, screenX / w * .7 + screenY / h * .3)) * 105;
        const hue = particle.spatialColor ? positionHue : particle.hue;
        ctx!.globalAlpha = particle.opacity * light * twinkleAlpha;
        ctx!.shadowColor = `hsl(${hue} 96% 64%)`;
        ctx!.shadowBlur = particle.glow * (1.2 + twinkle * .5);
        ctx!.fillStyle = `hsl(${hue} 24% 97%)`;
        ctx!.beginPath();
        ctx!.arc(screenX, screenY, particle.size / 2, 0, Math.PI * 2);
        ctx!.fill();
      });
      ctx!.shadowBlur = 0;

      if (!document.hidden && !motion.matches) frame = requestAnimationFrame(draw);
    }

    function restart() {
      cancelAnimationFrame(frame);
      previous = performance.now();
      if (!document.hidden) draw(previous);
    }
    refresh.current = restart;
    const observer = new ResizeObserver(restart);
    observer.observe(el);
    motion.addEventListener("change", restart);
    document.addEventListener("visibilitychange", restart);
    restart();
    return () => {
      refresh.current = () => {};
      cancelAnimationFrame(frame);
      observer.disconnect();
      motion.removeEventListener("change", restart);
      document.removeEventListener("visibilitychange", restart);
    };
  }, []);

  const label = platform === "youtube" ? "YouTube" : platform === "tiktok" ? "TikTok" : "Olho humano animado";
  return <canvas ref={canvas} className="particle-field" role="img" aria-label={label} />;
}
