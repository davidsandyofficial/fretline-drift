export const LAKE_VERTEX_SHADER = /* glsl */ `
  uniform float uCurveY;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float d = max(0.0, -wp.z);
    wp.y -= d * d * uCurveY;
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const LAKE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uBeat;
  uniform float uKickPhase;
  uniform float uOverdrive;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform vec3 uBasinColor;
  uniform vec3 uBassColor;
  uniform vec3 uTrebleColor;
  uniform float uStringEnergy[6];
  varying vec2 vUv;
  varying vec3 vWorldPos;

  void main() {
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float zScroll = vWorldPos.z - uTime * uSpeed * 0.45;
    float rip1 = sin(vWorldPos.x * 1.8 + zScroll * 0.6) * 0.032;
    float rip2 = cos(vWorldPos.x * 3.1 - zScroll * 1.1) * 0.018;

    // Concentric kick-synced water ripple radiating outward from beneath the floating pick
    float rDist = length(vec2(vWorldPos.x, vWorldPos.z * 0.65));
    float kickWave = sin(rDist * 1.1 - uKickPhase * 12.0);
    float kickRing = exp(-abs(rDist - uKickPhase * 16.0) * 0.42) * uBeat;
    vec3 n = normalize(vec3(rip1 + kickWave * 0.02 * uBeat, 1.0, rip2));

    float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 2.8);
    vec3 refl = reflect(-viewDir, n);

    vec3 mirrored = mix(uHorizonColor, uBasinColor * 0.65, smoothstep(0.0, 0.36, abs(refl.y)));

    vec3 sunDir = normalize(vec3(0.0, 0.14, -1.0));
    float sunSpec = pow(max(dot(refl, sunDir), 0.0), 26.0) * (1.25 + uBeat * 0.4);
    mirrored += uSunColor * sunSpec;
    mirrored += uSunColor * kickRing * 0.32;

    // Cubic falloff string reflections matching biome bass/treble palette
    for (int i = 0; i < 6; i++) {
      float sx = (float(i) - 2.5) * 1.48;
      float d = abs(vWorldPos.x - sx + rip1 * 2.5);
      float t = clamp(1.0 - d / 1.9, 0.0, 1.0);
      float glow = t * t * t * (0.14 + uStringEnergy[i] * 0.48);
      vec3 sCol = i < 3 ? uBassColor : uTrebleColor;
      mirrored += sCol * glow;
    }

    float deckShadow = 1.0 - smoothstep(3.8, 6.2, abs(vWorldPos.x));
    mirrored *= mix(1.0, 0.46, deckShadow);

    float fog = smoothstep(25.0, 140.0, -vWorldPos.z);
    vec3 col = mix(mirrored, uBasinColor, fog * 0.75);
    float alpha = mix(0.46, 0.92, clamp(fresnel, 0.0, 1.0)) * (1.0 - fog * 0.58);

    gl_FragColor = vec4(col, alpha);
  }
`;
