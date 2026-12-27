export const CLOUD_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/**
 * Procedural volumetric twilight cloud deck & froxel-style overhead atmospheric scattering.
 * Steps count scales cleanly with quality tier (uQuality: 0 = balanced 3-layer, 1 = ultra 6-step raymarch).
 */
export const CLOUD_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uBeat;
  uniform float uOverdrive;
  uniform float uSteps;
  varying vec2 vUv;
  varying vec3 vWorldPos;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float val = 0.0;
    float amp = 0.52;
    for (int i = 0; i < 4; i++) {
      val += amp * noise(p);
      p = p * 2.05 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return val;
  }

  void main() {
    vec2 p = vWorldPos.xz * 0.018;
    float density = 0.0;
    float lightAccum = 0.0;
    vec2 wind = vec2(uTime * 0.045, -uTime * 0.09);

    int steps = int(clamp(uSteps, 2.0, 6.0));
    for (int i = 0; i < 6; i++) {
      if (i >= steps) break;
      float fi = float(i) / max(1.0, uSteps - 1.0);
      vec2 sampleUv = p * (1.0 + fi * 0.25) + wind + vec2(fi * 0.35, -fi * 0.2);
      float n = fbm(sampleUv);
      float layer = smoothstep(0.42, 0.78, n);
      density += layer * (1.0 - fi * 0.4) / uSteps;
      lightAccum += layer * (0.45 + 0.55 * (1.0 - fi)) / uSteps;
    }

    // Distance & height fade into twilight sky dome
    float radial = length(vWorldPos.xz * vec2(0.0085, 0.0055));
    float mask = smoothstep(1.25, 0.25, radial);
    float alpha = clamp(density * 1.45 * mask, 0.0, 0.78);
    if (alpha < 0.01) discard;

    vec3 shadowCol = vec3(0.11, 0.09, 0.20);
    vec3 rimCol = mix(vec3(1.0, 0.58, 0.32), vec3(0.28, 0.90, 0.80), uOverdrive * 0.65);
    vec3 sunGlow = vec3(1.0, 0.82, 0.54) * (0.45 + uBeat * 0.14);

    // Stronger sunset scatter toward the horizon sun direction (-Z)
    float sunFactor = smoothstep(-20.0, -145.0, vWorldPos.z);
    vec3 col = mix(shadowCol, rimCol, clamp(lightAccum * 1.35, 0.0, 1.0));
    col += sunGlow * sunFactor * density * 0.9;

    gl_FragColor = vec4(col, alpha);
  }
`;
