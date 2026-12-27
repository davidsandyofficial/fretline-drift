export const POST_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * Single-pass cinematic composite shader combining:
 * - Selective quarter-res bloom (uBloomStrength)
 * - Lightweight screen-space contact-shading / SSAO approx (uSsaoStrength)
 * - Lightweight screen-space reflection / SSR sheen approx on lower highway/lake (uSsrStrength)
 * - Radial directional speed motion blur (uBlurStrength)
 * - Film color grade: split tone, lift/gamma/gain contrast, vignette, animated grain
 */
export const POST_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tBloom;
  uniform float uTime;
  uniform float uBlurStrength;
  uniform float uBloomStrength;
  uniform float uSsaoStrength;
  uniform float uSsrStrength;
  uniform float uOverdrive;
  uniform float uBeat;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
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

    // Technique 5a: Lightweight Screen-Space AO approximation (contact crevice darkening)
    if (uSsaoStrength > 0.005) {
      float eps = 0.0045;
      float lC = dot(col, vec3(0.299, 0.587, 0.114));
      float lU = dot(texture2D(tDiffuse, vUv + vec2(0.0, eps)).rgb, vec3(0.299, 0.587, 0.114));
      float lD = dot(texture2D(tDiffuse, vUv - vec2(0.0, eps)).rgb, vec3(0.299, 0.587, 0.114));
      float lL = dot(texture2D(tDiffuse, vUv - vec2(eps, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
      float lR = dot(texture2D(tDiffuse, vUv + vec2(eps, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
      float avgNeighbor = (lU + lD + lL + lR) * 0.25;
      float occlusion = max(0.0, avgNeighbor - lC) * 2.2;
      col *= 1.0 - clamp(occlusion * uSsaoStrength, 0.0, 0.32);
    }

    // Technique 5b: Lightweight Screen-Space Reflection sheen along lower glossy deck/lake band
    if (uSsrStrength > 0.005 && vUv.y < 0.44) {
      vec2 reflUv = vec2(vUv.x, clamp(0.88 - vUv.y, 0.0, 1.0));
      vec3 reflCol = texture2D(tDiffuse, reflUv).rgb;
      float reflMask = smoothstep(0.44, 0.08, vUv.y) * smoothstep(0.48, 0.0, abs(vUv.x - 0.5));
      col += reflCol * reflMask * uSsrStrength * 0.35;
    }

    // Technique 1: Additive selective bloom on bright emissive elements only
    if (uBloomStrength > 0.005) {
      vec3 bloom = texture2D(tBloom, vUv).rgb;
      col += bloom * uBloomStrength;
    }

    // Subtle edge chromatic sheen during Overdrive
    if (uOverdrive > 0.05) {
      float shift = 0.0022 * uOverdrive * smoothstep(0.25, 0.85, dist);
      col.r = mix(col.r, texture2D(tDiffuse, vUv + toEdge * shift).r, 0.6);
      col.b = mix(col.b, texture2D(tDiffuse, vUv - toEdge * shift).b, 0.6);
    }

    // Film Color Grade: lift / gamma / gain contrast
    col = max(col, 0.0);
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 shadowTint = mix(vec3(0.95, 0.97, 1.07), vec3(0.88, 1.04, 1.06), uOverdrive);
    vec3 highlightTint = mix(vec3(1.06, 1.01, 0.93), vec3(0.98, 1.06, 1.02), uOverdrive);
    col *= mix(shadowTint, highlightTint, smoothstep(0.18, 0.78, luma));

    col = pow(clamp(col, 0.0, 1.0), vec3(0.96));
    col = mix(col, col * col * (3.0 - 2.0 * col), 0.14 + uBeat * 0.04);

    // Subtle cinematic vignette
    float vig = 1.0 - smoothstep(0.46, 0.96, dist);
    col *= mix(0.68, 1.0, vig);

    // Ultra-fine animated film grain
    float grain = (hash(vUv * 480.0 + fract(uTime * 13.7)) - 0.5) * 0.02;
    col += grain;

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;
