import * as THREE from "three";

const backdropCapacity = 3200;

// The first stars can move into a shape. The rest stay at their sky coordinates.
export function createNightSky(formationCount: number) {
  const capacity = formationCount + backdropCapacity;
  const positions = new Float32Array(capacity * 3);
  const properties = new Float32Array(capacity * 4);
  for (let i = 0; i < capacity; i++) {
    positions[i * 3] = Math.random() * 2 - 1;
    positions[i * 3 + 1] = Math.random() * 2 - 1;
    properties.set([
      Math.pow(Math.random(), 4), // A few brilliant stars among many faint ones.
      Math.random(),             // Color temperature
      Math.random() * 2 * Math.PI,
      .65 + Math.random() * 1.6,
    ], i * 4);
  }

  const geometry = new THREE.BufferGeometry();
  const opacities = new Float32Array(capacity).fill(1);
  const colors = new Float32Array(capacity * 3);
  const dynamicAttributes = {
    position: new THREE.BufferAttribute(positions, 3),
    aOpacity: new THREE.BufferAttribute(opacities, 1),
    aStatusTint: new THREE.BufferAttribute(colors, 3),
  };
  for (const [name, attribute] of Object.entries(dynamicAttributes)) {
    geometry.setAttribute(name, attribute.setUsage(THREE.DynamicDrawUsage));
  }
  const formationAttributes = Object.values(dynamicAttributes);
  geometry.setAttribute("aStar", new THREE.BufferAttribute(properties, 4));
  const uniforms = { uSeconds: { value: 0 }, uPixelRatio: { value: 1 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec4 aStar;
      attribute float aOpacity;
      attribute vec3 aStatusTint;
      uniform float uSeconds, uPixelRatio;
      varying float vPower, vDiameter, vTwinkle;
      varying vec3 vTint;
      varying float vVisibility;
      float randomLevel(float interval, float seed) {
        return fract(sin(mod(interval, 4096.0) * 12.9898 + seed * 78.233) * 43758.5453);
      }

      void main() {
        vVisibility = aOpacity;
        vPower = aStar.x;
        // Interpolate between independent targets, keeping a floor even in a trough.
        float beat = uSeconds * (1.35 + aStar.w * 0.85) + aStar.z;
        float interval = floor(beat);
        float level = mix(randomLevel(interval, aStar.z), randomLevel(interval + 1.0, aStar.z),
                          smoothstep(0.0, 1.0, fract(beat)));
        float shimmer = 0.5 + 0.5 * sin(uSeconds * (4.0 + aStar.w) + aStar.z);
        float flicker = mix(0.28, 1.88, level) * mix(0.90, 1.05, shimmer);
        float amplitude = mix(1.0, 0.10, smoothstep(0.0, 1.0, vPower));
        vTwinkle = 1.0 + (flicker - 1.0) * amplitude;
        vTint = mix(vec3(0.39, 0.65, 1.0), vec3(0.92, 0.95, 1.0),
                    smoothstep(0.15, 0.64, aStar.y));
        vTint = mix(vTint, vec3(1.0, 0.62, 0.35), smoothstep(0.66, 0.94, aStar.y));
        if (dot(aStatusTint, aStatusTint) > 0.0) vTint = aStatusTint;
        vDiameter = 4.0 + 30.0 * vPower * vPower;
        gl_PointSize = vDiameter * uPixelRatio;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      varying float vPower, vDiameter, vTwinkle;
      varying vec3 vTint;
      varying float vVisibility;
      void main() {
        vec2 p = (gl_PointCoord - 0.5) * vDiameter;
        float r = length(p);
        float width = 0.54 + 0.76 * vPower;
        float core = exp(-dot(p,p) / (width * width));
        float halo = exp(-r / ((0.72 + 2.7 * vPower) * mix(0.78, 1.28, vTwinkle / 1.75))) * (0.10 + 0.31 * vPower);
        vec2 axes = abs(p);
        float ray = exp(-min(axes.x, axes.y) * 3.5 - r * 0.25);
        float spikes = smoothstep(0.78, 1.0, vPower) * ray * 0.45;
        float edge = 1.0 - smoothstep(0.38, 0.5, r / vDiameter);
        vec3 tint = mix(vTint, vec3(1.0), core * (0.20 + 0.58 * vPower));
        float intensity = (core * (0.63 + vPower) + halo + spikes) * edge * vTwinkle;
        gl_FragColor = vec4(tint, min(intensity, 1.0) * vVisibility);
      }
    `,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -1;
  return {
    points, positions, opacities, colors,
    updateFormation() {
      for (const attribute of formationAttributes) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, formationCount * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    },
    resize(width: number, height: number, ratio: number) {
      uniforms.uPixelRatio.value = ratio;
      geometry.setDrawRange(0, formationCount + Math.min(backdropCapacity, Math.ceil(width * height / 940)));
    },
    setTime(seconds: number) { uniforms.uSeconds.value = seconds; },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
