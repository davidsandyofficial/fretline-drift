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
  uniform float uScattering;
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uMidSky;
  uniform vec3 uHorizon;
  uniform vec3 uSunColor;
  varying vec3 vWorldPosition;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  // Henyey-Greenstein Mie forward-scattering phase function
  float hgPhase(float cosTheta, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
  }

  void main() {
    vec3 dir = normalize(vWorldPosition);
    float y = clamp(dir.y, 0.0, 1.0);

    vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.28, y));
    col = mix(col, uZenith, smoothstep(0.20, 0.80, y));

    vec3 sunDir = normalize(uSunDir);
    float sunDot = dot(dir, sunDir);
    float sunDotClamped = max(sunDot, 0.0);

    // Lightweight Rayleigh + Henyey-Greenstein Mie atmospheric scattering on Balanced/Ultra
    if (uScattering > 0.01) {
      float zenithOptical = pow(1.0 - y, 2.2);
      vec3 rayleigh = mix(uMidSky, uHorizon, zenithOptical) * (0.28 * zenithOptical);
      float mie = hgPhase(sunDot, 0.76) * (0.34 + uBeat * 0.06 + uOverdrive * 0.14);
      col += (rayleigh + uSunColor * mie) * uScattering * smoothstep(-0.08, 0.06, dir.y);
    }

    // Atmospheric sun glow & smooth fwidth anti-aliased horizontal scan slices inside sun disk
    float sunHalo = pow(sunDotClamped, 9.0) * (0.46 + uBeat * 0.15 + uOverdrive * 0.22);
    float sunCore = smoothstep(0.989, 0.9965, sunDotClamped);

    float sliceCoord = dir.y * 42.0 - 0.15;
    float sliceFrac = fract(sliceCoord);
    float sliceEdge = 0.18 + 0.06 * sin(uTime * 1.4);
    float sliceAA = max(fwidth(sliceCoord) * 1.25, 0.018);
    float sunSlice = smoothstep(sliceEdge - sliceAA, sliceEdge + sliceAA, sliceFrac);
    float diskMask = mix(1.0, sunSlice, smoothstep(0.18, 0.04, dir.y));

    vec3 coreCol = mix(uHorizon, uSunColor, smoothstep(0.03, 0.22, dir.y));
    col += coreCol * sunHalo * 0.88;
    col = mix(col, coreCol * (1.35 + uBeat * 0.20), sunCore * diskMask);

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

    // Undulating aurora ribbons responding to overdrive & beat
    float band = sin(dir.x * 5.8 + uTime * 0.72) * cos(dir.z * 3.9 - uTime * 0.48);
    float auroraAmp = 0.07 + uOverdrive * 0.16 + uBeat * 0.04;
    col += uSunColor * max(band, 0.0) * smoothstep(0.14, 0.58, y) * auroraAmp;

    // Seamless horizon mist transition below dir.y = 0 (eliminates dark seam)
    float below = smoothstep(0.02, -0.14, dir.y);
    col = mix(col, uHorizon * 0.82, below);

    gl_FragColor = vec4(col, 1.0);
  }
`;
