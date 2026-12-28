export const HIGHWAY_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying float vWorldZ;
  uniform float uCurveY;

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
  precision highp float;

  varying vec2 vUv;
  varying float vWorldZ;

  uniform float uTime;
  uniform float uScroll;
  uniform float uBeat;
  uniform float uOverdrive;
  uniform float uOverdriveCharge;
  uniform float uComboEnergy;
  uniform float uActiveLane;
  uniform float uLaneCount;
  uniform vec3 uBassColor;
  uniform vec3 uTrebleColor;
  uniform vec3 uHaloColor;
  uniform float uStringEnergy[6];

  void main() {
    float lanes = max(4.0, uLaneCount);

    // Subtle dark brushed metallic base glow (preserves PBR deck beneath)
    float grain = sin(vUv.x * 160.0) * 0.015 + sin((vUv.y * 55.0 - uScroll * 0.5)) * 0.015;
    vec3 brushed = vec3(0.015, 0.012, 0.024) + grain;

    // Luminous side rails (brighten diegetically with combo energy & Overdrive charge)
    float edgeDist = min(vUv.x, 1.0 - vUv.x);
    float sideRail = 1.0 - smoothstep(0.0, 0.036, edgeDist);
    vec3 railColor = mix(uBassColor, uTrebleColor, smoothstep(-10.0, -90.0, vWorldZ));
    railColor = mix(railColor, uHaloColor, uOverdrive * 0.55 + uComboEnergy * 0.25);

    // Diegetic Overdrive charge bar rising along the side rails
    float railFillMask = smoothstep(uOverdriveCharge + 0.02, uOverdriveCharge - 0.02, clamp((-vWorldZ) / 65.0, 0.0, 1.0));
    float railBoost = 1.15 + uComboEnergy * 0.5 + railFillMask * uOverdriveCharge * 0.85;

    // Crisp scrolling fret markers with analytic AA + diegetic combo glow
    float fretCoord = (vWorldZ - uScroll) * 0.16;
    float fretFrac = abs(fract(fretCoord) - 0.5);
    float fretAA = max(fwidth(fretCoord) * 1.35, 0.015);
    float fretLine = 1.0 - smoothstep(0.018, 0.018 + fretAA, fretFrac);
    float fretAlpha = clamp(fretLine, 0.0, 1.0) * (0.16 + uBeat * 0.14 + uComboEnergy * 0.22);

    // Crisp anti-aliased lane divider hairlines between active lanes (4 or 6)
    float laneCoord = vUv.x * lanes;
    float laneFrac = abs(fract(laneCoord) - 0.5);
    float laneDist = 0.5 - laneFrac;
    float laneAA = max(fwidth(laneCoord) * 1.25, 0.012);
    float laneEdgeMask = smoothstep(0.03, 0.10, edgeDist);
    float laneDivider = (1.0 - smoothstep(0.004, 0.004 + laneAA, laneDist)) * laneEdgeMask;

    // Active lane highlight
    float laneWidth = 1.0 / lanes;
    float distToActive = abs(laneCoord - (uActiveLane + 0.5));
    float laneGlow = (1.0 - smoothstep(0.0, 0.58, distToActive)) * (0.16 + uComboEnergy * 0.10);

    // Combine base deck + lane dividers + fret glow + active lane
    vec3 col = brushed;
    col += mix(uBassColor, uTrebleColor, 0.35 + uOverdrive * 0.45) * laneDivider * 0.20;
    col += railColor * fretAlpha;
    col += mix(uHaloColor, uTrebleColor, uOverdrive) * laneGlow;

    // Energy glow beneath plucked/held strings
    for (int i = 0; i < 6; i++) {
      if (float(i) >= lanes) break;
      float center = (float(i) + 0.5) * laneWidth;
      float e = uStringEnergy[i];
      if (e > 0.01) {
        float d = abs(vUv.x - center);
        float glow = exp(-d * (lanes * 7.5)) * e;
        vec3 sCol = float(i) < (lanes * 0.5) ? uBassColor : uTrebleColor;
        col += sCol * glow * 0.85;
      }
    }

    // Razor dual-layer sweet-spot strike bar at HIT_Z = 0 (pulses stronger when Overdrive is ready)
    float hitZ = abs(vWorldZ);
    float hitCore = 1.0 - smoothstep(0.04, 0.15 + fwidth(vWorldZ), hitZ);
    float hitHalo = exp(-hitZ * 1.85) * (0.38 + uBeat * 0.34 + uOverdriveCharge * 0.26);
    vec3 strikeColor = mix(uHaloColor, uTrebleColor, uOverdrive * 0.65 + step(0.99, uOverdriveCharge) * 0.35);
    col += strikeColor * hitHalo + mix(vec3(1.0), strikeColor, 0.32) * hitCore * (1.05 + uBeat * 0.45);

    // Side rails
    col = mix(col, railColor * railBoost, sideRail);

    // Distance fade into horizon fog
    float fade = smoothstep(-135.0, -45.0, vWorldZ);
    float alpha = mix(0.0, 0.94, fade);

    gl_FragColor = vec4(col, alpha);
  }
`;
