export const HIGHWAY_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying float vWorldZ;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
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

  varying vec2 vUv;
  varying float vWorldZ;

  void main() {
    // vUv.x: 0..1 across deck width (6 lanes)
    // vUv.y: 0..1 along highway length
    vec3 deckBase = vec3(0.042, 0.052, 0.088);
    vec3 brushed = deckBase + vec3(0.012) * sin(vUv.x * 160.0);

    // Subtle edge bevel lighting
    float edgeDist = min(vUv.x, 1.0 - vUv.x);
    float sideRail = 1.0 - smoothstep(0.0, 0.025, edgeDist);
    vec3 railColor = mix(vec3(0.96, 0.62, 0.35), vec3(0.22, 0.85, 0.75), uOverdrive);

    // Scrolling fret bars synced to musical scroll
    float fretCoord = fract(vUv.y * 14.0 - uScroll);
    float fretLine = smoothstep(0.96, 0.995, fretCoord) + smoothstep(0.04, 0.005, fretCoord);
    float fretAlpha = clamp(fretLine, 0.0, 1.0) * (0.16 + uBeat * 0.14);

    // Active lane highlight
    float laneWidth = 1.0 / 6.0;
    float laneIdx = vUv.x * 6.0;
    float distToActive = abs(laneIdx - (uActiveLane + 0.5));
    float laneGlow = (1.0 - smoothstep(0.0, 0.62, distToActive)) * 0.18;

    // Combine base deck + fret glow + active lane
    vec3 col = brushed;
    col += mix(vec3(0.96, 0.65, 0.38), vec3(0.24, 0.88, 0.78), uOverdrive) * fretAlpha;
    col += mix(vec3(0.96, 0.65, 0.38), vec3(0.24, 0.88, 0.78), uOverdrive) * laneGlow;

    // Energy glow beneath plucked strings
    for (int i = 0; i < 6; i++) {
      float center = (float(i) + 0.5) * laneWidth;
      float e = uStringEnergy[i];
      if (e > 0.01) {
        float d = abs(vUv.x - center);
        float glow = exp(-d * 48.0) * e;
        vec3 sCol = i < 3 ? vec3(0.96, 0.64, 0.34) : vec3(0.25, 0.86, 0.78);
        col += sCol * glow * 0.65;
      }
    }

    // Sweet-spot hit line highlight near the player pick
    float hitZ = abs(vWorldZ - 0.0);
    float hitBar = exp(-hitZ * 1.9) * (0.35 + uBeat * 0.35);
    col += mix(vec3(1.0, 0.88, 0.62), vec3(0.42, 1.0, 0.90), uOverdrive) * hitBar;

    // Side rails
    col = mix(col, railColor * 1.25, sideRail);

    // Distance fade into horizon fog
    float fade = smoothstep(-135.0, -45.0, vWorldZ);
    float alpha = mix(0.0, 0.94, fade);

    gl_FragColor = vec4(col, alpha);
  }
`;
