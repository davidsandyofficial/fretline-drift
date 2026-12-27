export const HIGHWAY_VERTEX_SHADER = /* glsl */ `
  uniform float uCurveY;
  varying vec2 vUv;
  varying float vWorldZ;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float d = max(0.0, -wp.z);
    wp.y -= d * d * uCurveY;
    vWorldZ = wp.z;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const HIGHWAY_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uScroll;
  uniform float uBeat;
  uniform float uOverdrive;
  uniform float uActiveLane;
  uniform float uStringEnergy[6];
  uniform vec3 uBassColor;
  uniform vec3 uTrebleColor;
  uniform vec3 uHaloColor;

  varying vec2 vUv;
  varying float vWorldZ;

  void main() {
    // vUv.x: 0..1 across deck width (6 lanes)
    // vUv.y: 0..1 along highway length
    vec3 deckBase = vec3(0.036, 0.044, 0.072);
    vec3 brushed = deckBase + vec3(0.010) * sin(vUv.x * 160.0);

    // Subtle edge bevel lighting synced to biome palette
    float edgeDist = min(vUv.x, 1.0 - vUv.x);
    float railAA = max(fwidth(vUv.x) * 1.4, 0.008);
    float sideRail = 1.0 - smoothstep(0.016 - railAA, 0.022 + railAA, edgeDist);
    vec3 railColor = mix(uBassColor, uTrebleColor, uOverdrive * 0.85);

    // Scrolling fret bars synced to musical scroll with fwidth AA
    float fretPos = vUv.y * 14.0 - uScroll;
    float fretCoord = abs(fract(fretPos) - 0.5);
    float fretDist = 0.5 - fretCoord;
    float fretAA = max(fwidth(fretPos) * 1.35, 0.018);
    float fretLine = 1.0 - smoothstep(0.012, 0.012 + fretAA, fretDist);
    float fretAlpha = clamp(fretLine, 0.0, 1.0) * (0.16 + uBeat * 0.14);

    // Crisp anti-aliased lane divider hairlines between the 6 strings
    float laneCoord = vUv.x * 6.0;
    float laneFrac = abs(fract(laneCoord) - 0.5);
    float laneDist = 0.5 - laneFrac;
    float laneAA = max(fwidth(laneCoord) * 1.25, 0.012);
    float laneEdgeMask = smoothstep(0.04, 0.12, edgeDist);
    float laneDivider = (1.0 - smoothstep(0.004, 0.004 + laneAA, laneDist)) * laneEdgeMask;

    // Active lane highlight
    float laneWidth = 1.0 / 6.0;
    float distToActive = abs(laneCoord - (uActiveLane + 0.5));
    float laneGlow = (1.0 - smoothstep(0.0, 0.62, distToActive)) * 0.16;

    // Combine base deck + lane dividers + fret glow + active lane
    vec3 col = brushed;
    col += mix(uBassColor, uTrebleColor, 0.35 + uOverdrive * 0.45) * laneDivider * 0.16;
    col += railColor * fretAlpha;
    col += mix(uHaloColor, uTrebleColor, uOverdrive) * laneGlow;

    // Energy glow beneath plucked strings
    for (int i = 0; i < 6; i++) {
      float center = (float(i) + 0.5) * laneWidth;
      float e = uStringEnergy[i];
      if (e > 0.01) {
        float d = abs(vUv.x - center);
        float glow = exp(-d * 48.0) * e;
        vec3 sCol = i < 3 ? uBassColor : uTrebleColor;
        col += sCol * glow * 0.72;
      }
    }

    // Razor dual-layer sweet-spot strike bar at HIT_Z = 0
    float hitZ = abs(vWorldZ);
    float hitCore = 1.0 - smoothstep(0.04, 0.14 + fwidth(vWorldZ), hitZ);
    float hitHalo = exp(-hitZ * 1.95) * (0.34 + uBeat * 0.32);
    vec3 strikeColor = mix(uHaloColor, uTrebleColor, uOverdrive * 0.65);
    col += strikeColor * hitHalo + mix(vec3(1.0), strikeColor, 0.35) * hitCore * (0.95 + uBeat * 0.45);

    // Side rails
    col = mix(col, railColor * 1.25, sideRail);

    // Distance fade into horizon fog
    float fade = smoothstep(-135.0, -45.0, vWorldZ);
    float alpha = mix(0.0, 0.94, fade);

    gl_FragColor = vec4(col, alpha);
  }
`;
