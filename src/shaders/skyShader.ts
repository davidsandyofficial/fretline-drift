export const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPosition;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

export const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uBeat;
  uniform float uOverdrive;
  uniform vec3 uSunDir;
  varying vec3 vWorldPosition;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  void main() {
    vec3 dir = normalize(vWorldPosition);
    float y = clamp(dir.y, 0.0, 1.0);

    // Twilight synth canyon palette: deep slate-indigo zenith -> warm copper-amber horizon
    vec3 zenith = vec3(0.035, 0.052, 0.095);
    vec3 midSky = vec3(0.145, 0.105, 0.215);
    vec3 horizon = mix(vec3(0.84, 0.39, 0.24), vec3(0.95, 0.62, 0.28), uOverdrive * 0.65);

    vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.30, y));
    col = mix(col, zenith, smoothstep(0.22, 0.82, y));

    // Atmospheric sun glow & subtle horizontal synth-wave scan slices inside sun disk
    vec3 sunDir = normalize(uSunDir);
    float sunDot = max(dot(dir, sunDir), 0.0);
    float sunHalo = pow(sunDot, 10.0) * (0.45 + uBeat * 0.14);
    float sunCore = smoothstep(0.990, 0.9965, sunDot);
    float sunSlice = step(0.18 + 0.08 * sin(uTime * 1.4), fract(dir.y * 42.0 - 0.15));
    float diskMask = mix(1.0, sunSlice, smoothstep(0.18, 0.04, dir.y));

    vec3 sunColor = mix(vec3(1.0, 0.56, 0.28), vec3(1.0, 0.91, 0.64), smoothstep(0.05, 0.22, dir.y));
    col += sunColor * sunHalo * 0.85;
    col = mix(col, sunColor * (1.25 + uBeat * 0.15), sunCore * diskMask);

    // Subtle stars in upper twilight sky
    vec2 starUv = dir.xz / (y + 0.35) * 90.0;
    vec2 cell = floor(starUv);
    float rnd = hash(cell);
    if (rnd > 0.992 && y > 0.18) {
      float twinkle = 0.55 + 0.45 * sin(uTime * (2.0 + rnd * 4.0) + rnd * 100.0);
      vec2 f = fract(starUv) - 0.5;
      float star = smoothstep(0.18, 0.02, length(f)) * smoothstep(0.18, 0.45, y);
      col += vec3(0.95, 0.92, 0.86) * star * twinkle * 0.85;
    }

    // Subtle overdrive teal aurora tint in upper sky
    if (uOverdrive > 0.01) {
      float band = sin(dir.x * 6.0 + uTime * 0.9) * cos(dir.z * 4.0 - uTime * 0.6);
      col += vec3(0.12, 0.78, 0.68) * max(band, 0.0) * smoothstep(0.15, 0.55, y) * 0.16 * uOverdrive;
    }

    // Horizon mist blend below equator
    float below = smoothstep(0.04, -0.06, dir.y);
    col = mix(col, vec3(0.08, 0.07, 0.12), below);

    gl_FragColor = vec4(col, 1.0);
  }
`;
