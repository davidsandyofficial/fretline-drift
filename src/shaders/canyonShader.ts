export const CANYON_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uBeat;
  varying float vElevation;
  varying float vDist;
  varying vec2 vWorldXZ;
  varying vec3 vWorldPos;

  void main() {
    vec3 pos = position;
    float absX = abs(pos.x);

    float corridor = smoothstep(8.0, 22.0, absX);
    float zScroll = pos.z - uTime * uSpeed;

    float ridge1 = sin(zScroll * 0.055 + absX * 0.11) * cos(absX * 0.17 - zScroll * 0.03);
    float ridge2 = sin(zScroll * 0.13 + pos.x * 0.25) * 0.45;
    float rockNoise = sin(zScroll * 0.42 + pos.x * 0.72) * 0.18;
    float peak = abs(ridge1 + ridge2 + rockNoise) * corridor * (11.5 + uBeat * 2.2);

    peak += smoothstep(14.5, 42.0, absX) * (9.5 + 4.5 * sin(zScroll * 0.025 + sign(pos.x)));

    pos.y += peak - 5.2;

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vElevation = pos.y + 5.2;
    vDist = -worldPos.z;
    vWorldXZ = vec2(worldPos.x, zScroll);
    vWorldPos = worldPos.xyz;

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const CANYON_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uBeat;
  uniform float uOverdrive;
  varying float vElevation;
  varying float vDist;
  varying vec2 vWorldXZ;
  varying vec3 vWorldPos;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float gridLine(vec2 p, float spacing, float width) {
    vec2 g = abs(fract(p / spacing - 0.5) - 0.5) / fwidth(p / spacing);
    float line = min(g.x, g.y);
    return 1.0 - min(line / width, 1.0);
  }

  void main() {
    float n = hash(floor(vWorldXZ * 1.4));
    vec3 baseCol = vec3(0.042, 0.052, 0.092) + n * 0.022;
    vec3 midCol = vec3(0.16, 0.10, 0.19);
    vec3 ridgeCol = mix(vec3(0.96, 0.58, 0.30), vec3(0.22, 0.86, 0.76), uOverdrive * 0.72);

    float hNorm = clamp(vElevation / 20.0, 0.0, 1.0);
    float ao = smoothstep(0.0, 0.38, hNorm) * 0.65 + 0.35;
    vec3 col = mix(baseCol, midCol, smoothstep(0.06, 0.65, hNorm)) * ao;

    // Subsurface scattering translucent backlight rim on upper canyon crests
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    vec3 sunDir = normalize(vec3(0.0, 0.14, -1.0));
    float sss = pow(max(dot(-viewDir, sunDir), 0.0), 3.0) * smoothstep(0.32, 0.92, hNorm);
    col += mix(vec3(1.0, 0.58, 0.30), vec3(0.32, 0.95, 0.86), uOverdrive * 0.6) * sss * 0.58;

    float contour = abs(fract(vElevation * 0.38) - 0.5);
    float contourMask = 1.0 - smoothstep(0.0, 0.08, contour);
    float majorGrid = gridLine(vWorldXZ, 6.0, 1.35);

    float glowIntensity = (contourMask * 0.42 + majorGrid * 0.26) * (0.65 + uBeat * 0.55);
    col += ridgeCol * glowIntensity * smoothstep(0.02, 0.4, hNorm + 0.15);

    // Technique 2: Layered exponential + height-based atmospheric scattering fog
    float expFog = 1.0 - exp(-max(0.0, vDist) * 0.0115);
    float heightDensity = exp(-max(0.0, vWorldPos.y + 4.0) * 0.16);
    float layeredFog = clamp(expFog * (0.55 + heightDensity * 0.9), 0.0, 1.0);
    vec3 basinMist = vec3(0.28, 0.16, 0.28);
    vec3 horizonMist = mix(vec3(0.76, 0.38, 0.24), vec3(0.24, 0.78, 0.72), uOverdrive * 0.38);
    vec3 fogColor = mix(horizonMist, basinMist, heightDensity * 0.65);
    col = mix(col, fogColor, layeredFog);

    gl_FragColor = vec4(col, 1.0);
  }
`;
