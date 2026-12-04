"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { createNightSky } from "./nightSky";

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
type GlobePoint = Point & { z: number; land: boolean };
type Particle = { x: number; y: number; homeX: number; homeY: number; offsetX: number; offsetY: number; velocityX: number; velocityY: number; phase: number; speed: number; arrivalDelay: number; curveX: number; curveY: number; };
type DownloadVisualState = "idle" | "loading" | "error" | "success";

const continentPolygons: Array<Array<[number, number]>> = [
  [[-168, 70], [-145, 70], [-130, 58], [-125, 48], [-118, 32], [-105, 25], [-98, 16], [-82, 8], [-77, 25], [-80, 32], [-67, 45], [-58, 52], [-80, 60], [-100, 73], [-130, 72]],
  [[-81, 12], [-70, 9], [-60, 5], [-49, -2], [-43, -14], [-52, -27], [-60, -40], [-69, -55], [-76, -38], [-73, -18], [-80, -4]],
  [[-52, 82], [-24, 80], [-18, 68], [-42, 58], [-58, 65]],
  [[-11, 36], [4, 37], [14, 32], [30, 31], [42, 12], [50, 11], [44, -12], [34, -29], [18, -35], [8, -17], [-1, 5], [-17, 15], [-8, 29]],
  [[-10, 36], [-9, 57], [2, 61], [10, 55], [18, 58], [28, 70], [48, 68], [60, 55], [80, 57], [95, 70], [130, 70], [160, 62], [178, 52], [155, 42], [142, 35], [130, 32], [122, 20], [109, 8], [100, 5], [92, 21], [78, 8], [67, 24], [55, 26], [48, 40], [36, 35], [28, 40], [18, 37], [10, 42], [0, 36]],
  [[112, -11], [130, -10], [153, -24], [150, -39], [132, -44], [115, -34]],
  [[47, -13], [51, -13], [51, -25], [47, -25]],
];

function isLand(longitude: number, latitude: number) {
  return continentPolygons.some((polygon) => {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [xi, yi] = polygon[i];
      const [xj, yj] = polygon[j];
      const intersects = (yi > latitude) !== (yj > latitude)
        && longitude < ((xj - xi) * (latitude - yi)) / (yj - yi) + xi;
      if (intersects) inside = !inside;
    }
    return inside;
  });
}

function samplePolyline(points: Point[], progress: number): Point {
  const segments = points.slice(1).map((point, index) => {
    const start = points[index];
    return { start, end: point, length: Math.hypot(point.x - start.x, point.y - start.y) };
  });
  const totalLength = segments.reduce((sum, segment) => sum + segment.length, 0);
  let distance = Math.max(0, Math.min(1, progress)) * totalLength;
  for (const segment of segments) {
    if (distance <= segment.length) {
      const t = segment.length ? distance / segment.length : 0;
      return {
        x: segment.start.x + (segment.end.x - segment.start.x) * t,
        y: segment.start.y + (segment.end.y - segment.start.y) * t,
      };
    }
    distance -= segment.length;
  }
  return points[points.length - 1];
}

function sampleStroke(points: Point[], progress: number, halfWidth: number): Point {
  const center = samplePolyline(points, progress);
  const before = samplePolyline(points, Math.max(0, progress - .003));
  const after = samplePolyline(points, Math.min(1, progress + .003));
  const dx = after.x - before.x;
  const dy = after.y - before.y;
  const length = Math.hypot(dx, dy) || 1;
  const offset = (Math.random() * 2 - 1) * halfWidth;
  return { x: center.x - (dy / length) * offset, y: center.y + (dx / length) * offset };
}

const SKY_HOLD_SECONDS = .85;
const FORMATION_DURATION_SECONDS = 4.5;
const FORMATION_STAGGER_SECONDS = 1.8;
const FORMATION_CURVE_SPREAD = .11;
const LOGO_TRANSITION_SPEED = 1.8;
const EYE_MOTION_RESPONSE = 6;
const EYE_CENTER_X = .5;
const EYE_CENTER_Y = .33;
const POINTER_RADIUS = 150;
const FAST_POINTER_SPEED = 620;
const RETURN_SPRING = 14;
const PARTICLE_DAMPING = 7;

export default function ParticleField({ url, downloadState, progress }: { url: string; downloadState: DownloadVisualState; progress: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const platform = platformFor(url);
  const active = useRef(platform);
  const downloadVisual = useRef({ state: downloadState, progress });
  const platformTransitionAt = useRef(0);
  const refresh = useRef<() => void>(() => {});
  useEffect(() => {
    if (active.current !== platform) platformTransitionAt.current = performance.now();
    active.current = platform;
    refresh.current();
  }, [platform]);

  useEffect(() => {
    downloadVisual.current = { state: downloadState, progress };
    refresh.current();
  }, [downloadState, progress]);

  useEffect(() => {
    const el = canvas.current!;
    const maskCanvas = document.createElement("canvas");
    const ctx = maskCanvas.getContext("2d");
    if (!ctx) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: el, alpha: true, antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: true });
    } catch {
      return;
    }
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(0, 1, 0, 1, .1, 10);
    camera.position.z = 1;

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
          { x, y: -edge, region: "lid", flow: (i / 170 + offset) * .5, lane: (Math.random() - .5) * 4 },
          { x: x + (Math.random() - .5) * .5, y: edge, region: "lid", flow: .5 + ((169 - i) / 170 + offset) * .5, lane: (Math.random() - .5) * 4 },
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
    const formationParticleCount = Math.max(eye.length, targets.youtube.length, targets.tiktok.length);
    const count = formationParticleCount;
    const globePoints: GlobePoint[] = Array.from({ length: formationParticleCount }, (_, index) => {
      let longitude: number;
      let latitude: number;
      if (index % 4 === 0) {
        const meridianIndex = Math.floor(index / 4);
        const meridian = meridianIndex % 12;
        const step = Math.floor(meridianIndex / 12);
        longitude = -Math.PI + ((meridian + .5) / 12) * Math.PI * 2;
        latitude = -Math.PI / 2 + ((step + .5) / 24) * Math.PI;
      } else if (index % 4 === 1) {
        const parallelIndex = Math.floor(index / 4);
        const parallel = [-72, -54, -36, -18, 18, 36, 54, 72][parallelIndex % 8];
        const step = Math.floor(parallelIndex / 8);
        longitude = -Math.PI + ((step + .5) / 36) * Math.PI * 2;
        latitude = (parallel * Math.PI) / 180;
      } else {
        const y = 1 - (2 * (index + .5)) / count;
        const radial = Math.sqrt(Math.max(0, 1 - y * y));
        const angle = index * Math.PI * (3 - Math.sqrt(5));
        const x = Math.cos(angle) * radial;
        const z = Math.sin(angle) * radial;
        longitude = Math.atan2(x, z);
        latitude = Math.asin(y);
      }
      const cosLatitude = Math.cos(latitude);
      const x = cosLatitude * Math.sin(longitude);
      const y = Math.sin(latitude);
      const z = cosLatitude * Math.cos(longitude);
      return {
        x,
        y,
        z,
        land: isLand((longitude * 180) / Math.PI, (latitude * 180) / Math.PI),
      };
    });
    const errorTargets: Point[] = Array.from({ length: formationParticleCount }, (_, index) => {
      const lineProgress = Math.floor(index / 2) / Math.ceil(formationParticleCount / 2);
      return index % 2 === 0
        ? sampleStroke([{ x: -26, y: -26 }, { x: 26, y: 26 }], lineProgress, 6)
        : sampleStroke([{ x: 26, y: -26 }, { x: -26, y: 26 }], lineProgress, 6);
    });
    const successTargets = Array.from({ length: formationParticleCount }, (_, index) =>
      sampleStroke([{ x: -28, y: 0 }, { x: -8, y: 20 }, { x: 28, y: -26 }], index / formationParticleCount, 6)
    );
    const sky = createNightSky(count);
    const { positions, colors, opacities } = sky;
    scene.add(sky.points);
    const particles: Particle[] = Array.from({ length: count }, (_, index) => {
      const homeX = (1 + positions[index * 3]) / 2;
      const homeY = (1 - positions[index * 3 + 1]) / 2;
      return {
        x: homeX,
        y: homeY,
        homeX,
        homeY,
        offsetX: 0,
        offsetY: 0,
        velocityX: 0,
        velocityY: 0,
        phase: Math.random() * Math.PI * 2,
        speed: .2 + Math.random() * .35,
        arrivalDelay: Math.random() * FORMATION_STAGGER_SECONDS,
        curveX: (Math.random() - .5) * FORMATION_CURVE_SPREAD,
        curveY: (Math.random() - .5) * FORMATION_CURVE_SPREAD,
      };
    });
    let formationStartedAt: number | undefined;
    let formationComplete = false;

    const tint = new THREE.Color();

    function onPointerMove(event: PointerEvent) {
      const bounds = el.getBoundingClientRect();
      pointerX = event.clientX - bounds.left;
      pointerY = event.clientY - bounds.top;
      pointerInside = pointerX >= 0 && pointerX <= bounds.width && pointerY >= 0 && pointerY <= bounds.height;
      const now = performance.now();
      const elapsed = Math.max(.001, (now - lastPointerAt) / 1000);
      pointerSpeed = Math.hypot(event.clientX - lastPointerX, event.clientY - lastPointerY) / elapsed;
      pointerUpdatedAt = now;
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      lastPointerAt = now;
    }
    function onPointerEnd(event: PointerEvent) {
      if (event.pointerType !== "mouse") pointerInside = false;
    }
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerEnd, { passive: true });
    window.addEventListener("pointercancel", onPointerEnd, { passive: true });

    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let previous = 0;
    let renderedWidth = 0;
    let renderedHeight = 0;
    let renderedRatio = 0;
    let pointerX = 0;
    let pointerY = 0;
    let pointerSpeed = 0;
    let pointerUpdatedAt = 0;
    let pointerInside = false;
    let lastPointerX = 0;
    let lastPointerY = 0;
    let lastPointerAt = 0;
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
      if (w !== renderedWidth || h !== renderedHeight || ratio !== renderedRatio) {
        renderer.setPixelRatio(ratio);
        renderer.setSize(w, h, false);
        sky.resize(w, h, ratio);
        renderedWidth = w;
        renderedHeight = h;
        renderedRatio = ratio;
      }

      formationStartedAt ??= now;
      const elapsed = (now - formationStartedAt) / 1000 - SKY_HOLD_SECONDS;
      const current = active.current;
      const visual = downloadVisual.current;
      const statusActive = visual.state !== "idle";
      if (motion.matches || statusActive || elapsed >= FORMATION_STAGGER_SECONDS + FORMATION_DURATION_SECONDS) {
        formationComplete = true;
      }
      const points = current ? targets[current] : eye;
      const eyeScale = Math.min(w / 140, h / 96, 2.7) * .64;
      const platformScale = Math.min(w / 32, 138 / 28);
      const statusScale = Math.min(w / 100, h / 74, 3) * .88;
      const eyeBlend = motion.matches ? 1 : 1 - Math.exp(-dt * EYE_MOTION_RESPONSE);
      const transitioning = Boolean(current) || now - platformTransitionAt.current < 2200;
      const blend = motion.matches ? 1 : 1 - Math.exp(-dt * (transitioning ? LOGO_TRANSITION_SPEED : EYE_MOTION_RESPONSE));
      const isPlatformTarget = !statusActive && Boolean(current);
      const scale = isPlatformTarget ? platformScale : statusActive ? statusScale : eyeScale;

      let blink = 0;
      if (!current && !statusActive && !motion.matches) {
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
      const globeRotation = motion.matches ? 0 : now * .00045;
      const globeCos = Math.cos(globeRotation);
      const globeSin = Math.sin(globeRotation);
      particles.forEach((particle, index) => {
        let target: EyePoint | Point | undefined = points[index];
        let globeVisibility = 1;
        let globeLand = false;
        if (statusActive) {
          if (visual.state === "loading") {
            const globe = globePoints[index];
            const rotatedX = globe.x * globeCos + globe.z * globeSin;
            const rotatedZ = globe.z * globeCos - globe.x * globeSin;
            const facing = Math.max(0, Math.min(1, (rotatedZ + .12) / .26));
            globeVisibility = facing * facing * (3 - 2 * facing);
            globeLand = globe.land;
            target = { x: rotatedX * 28, y: -globe.y * 28 };
          } else {
            target = (visual.state === "error" ? errorTargets : successTargets)[index];
          }
        }
        const t = now * .001 * particle.speed + particle.phase;
        let localX = target?.x ?? 0;
        let localY = target?.y ?? 0;
        const region = target && !statusActive && !current && "region" in target ? target.region : null;
        let visible = true;
        if (region === "lid" && target && "flow" in target && typeof target.flow === "number") {
          const flow = (target.flow + now * .000006 * (.8 + particle.speed)) % 1;
          if (flow < .5) {
            localX = -62 + flow * 248;
            const lidEdge = 29 * Math.sin(((localX + 62) / 124) * Math.PI);
            const lane = ("lane" in target && typeof target.lane === "number" ? target.lane : 0) * Math.min(1, lidEdge / 8) * (1 - blink);
            localY = -lidEdge + blink * lidEdge * 1.76 + lane;
          } else {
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
        const targetX = target ? localX - (isPlatformTarget ? 12 : 0) : 0;
        const targetY = target ? localY - (isPlatformTarget ? 12 : 0) : 0;
        const x = target
          ? EYE_CENTER_X + targetX * scale / w
          : particle.homeX;
        const y = target
          ? EYE_CENTER_Y + targetY * scale / h
          : particle.homeY;

        const formationProgress = Math.min(1, Math.max(0,
          elapsed - particle.arrivalDelay
        ) / FORMATION_DURATION_SECONDS);
        const easedFormation = formationComplete ? 1 : formationProgress * formationProgress * (3 - 2 * formationProgress);
        if (formationProgress < 1 && !formationComplete) {
          const arc = Math.sin(Math.PI * easedFormation);
          particle.x = particle.homeX + (x - particle.homeX) * easedFormation + particle.curveX * arc;
          particle.y = particle.homeY + (y - particle.homeY) * easedFormation + particle.curveY * arc;
        } else {
          const particleBlend = statusActive
            ? eyeBlend
            : region === "lid" && !current && !transitioning && blink > 0
            ? 1
            : current || transitioning ? blend : eyeBlend;
          particle.x += (x - particle.x) * particleBlend;
          particle.y += (y - particle.y) * particleBlend;
        }
        const baseScreenX = particle.x * w + offsetX * scale * easedFormation;
        const baseScreenY = particle.y * h + offsetY * scale * easedFormation;
        const pointerAge = now - pointerUpdatedAt;
        const effectivePointerSpeed = pointerAge < 140 ? pointerSpeed : 0;
        if (pointerInside && formationComplete && !statusActive) {
          const dx = pointerX - baseScreenX - particle.offsetX;
          const dy = pointerY - baseScreenY - particle.offsetY;
          const distance = Math.hypot(dx, dy);
          if (distance < POINTER_RADIUS && distance > .001) {
            const falloff = (1 - distance / POINTER_RADIUS) ** 2;
            const force = effectivePointerSpeed > FAST_POINTER_SPEED ? -2600 : -1500;
            particle.velocityX += dx / distance * force * falloff * dt;
            particle.velocityY += dy / distance * force * falloff * dt;
          }
        }
        particle.velocityX += (-particle.offsetX * RETURN_SPRING - particle.velocityX * PARTICLE_DAMPING) * dt;
        particle.velocityY += (-particle.offsetY * RETURN_SPRING - particle.velocityY * PARTICLE_DAMPING) * dt;
        particle.offsetX += particle.velocityX * dt;
        particle.offsetY += particle.velocityY * dt;
        if ((region === "sclera" || region === "iris") && formationComplete) {
          const renderedX = ((particle.x - EYE_CENTER_X) * w / scale) + offsetX + (blink > 0 ? particle.offsetX / scale : 0);
          const renderedY = ((particle.y - EYE_CENTER_Y) * h / scale) + offsetY + (blink > 0 ? particle.offsetY / scale : 0);
          const lidEdge = 29 * Math.sin((Math.max(-62, Math.min(62, renderedX)) + 62) * Math.PI / 124);
          const upperLid = -lidEdge + blink * lidEdge * 1.76;
          const lowerLid = lidEdge - blink * lidEdge * .24;
          visible = visible && blink < 1 && renderedX >= -62 && renderedX <= 62 && renderedY >= upperLid && renderedY <= lowerLid;
        }
        let light = 1;
        if (region === "sclera" || region === "iris") {
          const nx = (localX + offsetX) / 62;
          const ny = (localY + offsetY) / 62;
          const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
          light = .42 + .58 * Math.max(0, -.4 * nx - .45 * ny + .8 * nz);
        }
        const positionIndex = index * 3;
        positions[positionIndex] = 2 * (baseScreenX + particle.offsetX) / w - 1;
        positions[positionIndex + 1] = 1 - 2 * (baseScreenY + particle.offsetY) / h;
        if (statusActive && visual.state === "loading") {
          const shade = .5 + .5 * Math.sin(particle.phase * 1.73);
          const blueHue = (globeLand ? .588 : .59) + shade * .035;
          const saturation = (globeLand ? 1 : .42) + shade * .64;
          const lightness = (globeLand ? .72 : .66) - shade * .11;
          tint.setHSL(blueHue, saturation, lightness);
        } else if (statusActive && visual.state === "error") {
          const shade = .5 + .5 * Math.sin(particle.phase * 1.73);
          tint.setHSL((.995 + shade * .035) % 1, .8 + shade * .18, .58 + shade * .1);
        } else if (statusActive && visual.state === "success") {
          const shade = .5 + .5 * Math.sin(particle.phase * 1.73);
          tint.setHSL(.3 + shade * .07, .76 + shade * .2, .57 + shade * .1);
        } else {
          tint.setRGB(0, 0, 0);
        }
        colors[positionIndex] = tint.r;
        colors[positionIndex + 1] = tint.g;
        colors[positionIndex + 2] = tint.b;
        const targetOpacity = visible ? light * globeVisibility : 0;
        opacities[index] = 1 + (targetOpacity - 1) * easedFormation;
      });
      sky.updateFormation();
      sky.setTime(motion.matches ? 0 : now / 1000);
      renderer.render(scene, camera);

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
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      scene.remove(sky.points);
      sky.dispose();
      renderer.dispose();
    };
  }, []);

  const label = downloadState === "loading"
    ? "Download em andamento"
    : downloadState === "error"
      ? "Erro no download"
      : downloadState === "success"
        ? "Download concluído"
        : platform === "youtube" ? "YouTube" : platform === "tiktok" ? "TikTok" : "Olho humano animado";
  return <canvas ref={canvas} className="pointer-events-none fixed inset-0 z-0 block h-svh w-screen" role="img" aria-label={label} />;
}
