export const LAKE_VERTEX_SHADER = /* glsl */ `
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
 * Lightweight mobile-first Fresnel planar mirror lake beneath the floating 6-string highway.
 * Reflects the twilight sun disc, horizon gradient, and glowing guitar string ribbons in real time.
 */
export const LAKE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uBeat;
  uniform float uOverdrive;
  uniform float uStringEnergy[6];
  varying vec2 vUv;
  varying vec3 vWorldPos;

  void main() {
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    // Subtle micro-ripple normal perturbation along the lake surface
    float zScroll = vWorldPos.z - uTime * uSpeed * 0.45;
    float rip1 = sin(vWorldPos.x * 1.8 + zScroll * 0.6) * 0.035;
    float rip2 = cos(vWorldPos.x * 3.1 - zScroll * 1.1) * 0.02;
    vec3 n = normalize(vec3(rip1, 1.0, rip2));

    float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 2.8);
    vec3 refl = reflect(-viewDir, n);

    // Mirror twilight sky color gradient
    vec3 horizonCol = mix(vec3(0.86, 0.42, 0.24), vec3(0.24, 0.86, 0.78), uOverdrive * 0.55);
    vec3 skyCol = vec3(0.06, 0.07, 0.14);
    vec3 mirrored = mix(horizonCol, skyCol, smoothstep(0.0, 0.36, abs(refl.y)));

    // Crisp sun column reflection streaking across water ripples
    vec3 sunDir = normalize(vec3(0.0, 0.14, -1.0));
    float sunSpec = pow(max(dot(refl, sunDir), 0.0), 28.0) * (1.2 + uBeat * 0.35);
    mirrored += vec3(1.0, 0.78, 0.48) * sunSpec;

    // Reflected luminous glow of the 6 floating strings directly above the lake
    for (int i = 0; i < 6; i++) {
      float sx = (float(i) - 2.5) * 1.48;
      float d = abs(vWorldPos.x - sx + rip1 * 2.5);
      float glow = exp(-d * 1.9) * (0.14 + uStringEnergy[i] * 0.45);
      vec3 sCol = i < 3 ? vec3(0.96, 0.64, 0.34) : vec3(0.25, 0.86, 0.78);
      mirrored += sCol * glow;
    }

    // Dark basin AO directly underneath the floating highway deck
    float deckShadow = 1.0 - smoothstep(3.8, 6.2, abs(vWorldPos.x));
    mirrored *= mix(1.0, 0.48, deckShadow);

    float fog = smoothstep(25.0, 140.0, -vWorldPos.z);
    vec3 col = mix(mirrored, vec3(0.28, 0.16, 0.22), fog * 0.75);
    float alpha = mix(0.45, 0.92, clamp(fresnel, 0.0, 1.0)) * (1.0 - fog * 0.6);

    gl_FragColor = vec4(col, alpha);
  }
`;
