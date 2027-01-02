export const POST_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * Single-pass cinematic composite shader combining:
 * - Selective quarter-res soft-knee bloom (uBloomStrength)
 * - Radial directional speed motion blur (uBlurStrength)
 * - Subtle overdrive chromatic sheen
 * - ACES Filmic tone mapping + proper linear→sRGB encode
 * - Subtle film split-tone grade, vignette, animated grain
 */
export const POST_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tBloom;
  uniform float uTime;
  uniform float uBlurStrength;
  uniform float uBloomStrength;
  uniform float uOverdrive;
  uniform float uBeat;
  uniform float uHitFlash;
  uniform float uReducedMotion;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  vec3 acesFilm(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    vec2 center = vec2(0.5, 0.44);
    vec2 toEdge = vUv - center;
    float dist = length(toEdge);

    vec3 col;
    if (uBlurStrength > 0.001 && dist > 0.06) {
      vec2 dir = toEdge * uBlurStrength * smoothstep(0.08, 0.72, dist);
      col  = texture2D(tDiffuse, vUv).rgb * 0.34;
      col += texture2D(tDiffuse, vUv - dir * 0.35).rgb * 0.22;
      col += texture2D(tDiffuse, vUv - dir * 0.75).rgb * 0.16;
      col += texture2D(tDiffuse, vUv + dir * 0.35).rgb * 0.16;
      col += texture2D(tDiffuse, vUv + dir * 0.75).rgb * 0.12;
    } else {
      col = texture2D(tDiffuse, vUv).rgb;
    }

    // Additive selective bloom on bright emissive elements only (in linear HDR space)
    if (uBloomStrength > 0.005) {
      vec3 bloom = texture2D(tBloom, vUv).rgb;
      float hitBoost = (1.0 - uReducedMotion) * uHitFlash * 0.45;
      col += bloom * (uBloomStrength + hitBoost);
    }

    // Subtle edge chromatic sheen during Overdrive (disabled in reduced-motion)
    if (uOverdrive > 0.05 && uReducedMotion < 0.5) {
      float shift = 0.0020 * uOverdrive * smoothstep(0.26, 0.86, dist);
      col.r = mix(col.r, texture2D(tDiffuse, vUv + toEdge * shift).r, 0.55);
      col.b = mix(col.b, texture2D(tDiffuse, vUv - toEdge * shift).b, 0.55);
    }

    // Subtle linear split-tone before ACES Filmic tone mapping
    col = max(col, 0.0);
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    vec3 shadowTint = mix(vec3(0.95, 0.97, 1.06), vec3(0.90, 1.03, 1.06), uOverdrive);
    vec3 highlightTint = mix(vec3(1.05, 1.01, 0.94), vec3(0.98, 1.05, 1.02), uOverdrive);
    col *= mix(shadowTint, highlightTint, smoothstep(0.12, 0.78, luma));

    // ACES Filmic tone mapping (HDR linear -> [0,1] linear)
    float beatLift = (1.0 - uReducedMotion) * (uBeat * 0.035 + uHitFlash * 0.09);
    col = acesFilm(col * (1.02 + beatLift));

    // Linear -> sRGB display encoding
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));

    // Subtle cinematic vignette (lifts slightly on Perfect hit)
    float vig = 1.0 - smoothstep(0.48, 0.98, dist);
    float vigFloor = mix(0.72, 0.80, (1.0 - uReducedMotion) * uHitFlash);
    col *= mix(vigFloor, 1.0, vig);

    // Ultra-fine animated film grain
    float grain = (hash(vUv * 480.0 + fract(uTime * 13.7)) - 0.5) * 0.016;
    col += grain;

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;
