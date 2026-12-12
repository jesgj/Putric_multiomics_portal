#version 300 es
precision highp float;

uniform float time;
uniform vec4 scene;      // centre x, waterline y, half length, daylight
uniform vec2 shadow;     // submerged opaque zooid cluster horizontal extent
uniform vec2 source;     // bright cloud-gap light source UV
uniform bool particles;

const float crop = 0.955;
const float aspect = 1672.0 / 941.0;
const int NUM_WAVES = 8;
const int TRAIL_LEN = 33;

// Physical deep-water gravity-capillary dispersion (matching swell.js).
const float G_SIM = 2.95;
const float SIGMA_SIM = 0.000243;

uniform vec4 waves[NUM_WAVES]; // (kx, kz, amplitude, phase - omega*time)
uniform vec4 pose;             // surge, heave, pitch, elastic bladder flex
uniform vec4 camera;           // bob parallax, rigid roll, rigid pitch, lateral sway
uniform vec4 atmosphere;       // integrated cloud travel, wind gust, hull radiation, tuft sway
uniform float waterline[33];
uniform float horizonLine[33];

// Smooth Catmull-Rom interpolation of 33-point horizontal profiles (pixels).
float catmullRom(float a, float b, float c, float d, float f) {
  return b + 0.5 * f * ((c - a) + f * ((2.0 * a - 5.0 * b + 4.0 * c - d) + f * (3.0 * (b - c) + d - a)));
}

float lineHeight(float u) {
  float index = clamp(u * 32.0, 0.0, 31.9999);
  int i = int(index);
  return catmullRom(
    waterline[max(0, i - 1)],
    waterline[i],
    waterline[i + 1],
    waterline[min(32, i + 2)],
    fract(index)
  );
}

float horizonHeight(float u) {
  float index = clamp(u * 32.0, 0.0, 31.9999);
  int i = int(index);
  return catmullRom(
    horizonLine[max(0, i - 1)],
    horizonLine[i],
    horizonLine[i + 1],
    horizonLine[min(32, i + 2)],
    fract(index)
  );
}

// Exact sRGB <-> linear light conversions with gentle filmic highlight roll-off.
vec3 toLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(hi, lo, lessThanEqual(c, vec3(0.04045)));
}

vec3 toSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  vec3 rolled = c / (1.0 + max(c - 0.88, vec3(0.0)) * 0.40);
  vec3 lo = rolled * 12.92;
  vec3 hi = 1.055 * pow(rolled, vec3(1.0 / 2.4)) - 0.055;
  return clamp(mix(hi, lo, lessThanEqual(rolled, vec3(0.0031308))), 0.0, 1.0);
}

// Fast, artifact-free 2D value noise & 3-octave organic fBM for clouds and eddies.
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  float amp = 0.52;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; ++i) {
    v += amp * noise2(p);
    p = rot * p * 2.07 + vec2(17.1, 31.7);
    amp *= 0.48;
  }
  return v;
}

// Directional Gerstner/trochoidal gravity wave elevation and slope.
// Screen +y is downward (crest < 0), +z recedes toward the horizon.
vec3 swell(vec2 p) {
  vec3 sea = vec3(0.0);
  for (int i = 0; i < NUM_WAVES; ++i) {
    vec4 w = waves[i];
    float angle = dot(w.xy, p) + w.w;
    // Second-order Stokes sharpening subtly peaks crests and flattens troughs.
    float s = sin(angle);
    float c = cos(angle);
    float kLen = length(w.xy);
    float steep = clamp(0.45 * w.z * kLen, 0.0, 0.14);
    sea.x += w.z * (s - 0.5 * steep * cos(2.0 * angle));
    sea.yz += w.z * w.xy * (c + steep * sin(2.0 * angle));
  }
  return sea;
}

// Full 3D perspective Gerstner wave field with distance-aware high-frequency anti-aliasing
// and trochoidal horizontal displacement for realistic rolling ocean surface swells.
vec3 swellPerspective(vec2 p, float distZ, out vec2 horizDisp) {
  vec3 sea = vec3(0.0);
  horizDisp = vec2(0.0);
  for (int i = 0; i < NUM_WAVES; ++i) {
    vec4 w = waves[i];
    float kLen = length(w.xy);
    // Smoothly damp short waves at far perspective distance to prevent horizon aliasing.
    float aa = exp(-0.045 * kLen * max(0.0, distZ));
    float amp = w.z * aa;
    float angle = dot(w.xy, p) + w.w;
    float s = sin(angle);
    float c = cos(angle);
    float steep = clamp(0.45 * amp * kLen, 0.0, 0.14);
    sea.x += amp * (s - 0.5 * steep * cos(2.0 * angle));
    sea.yz += amp * w.xy * (c + steep * sin(2.0 * angle));
    horizDisp -= (w.xy / max(kLen, 0.001)) * (0.52 * amp * c);
  }
  return sea;
}

// Analytical surface curvature at the refracted air-water entry point using exact G_SIM/SIGMA_SIM.
// Positive curvature (with +y downward) corresponds to a convex wave crest focusing sunlight.
float swellCurvature(vec2 p) {
  float curv = 0.0;
  for (int i = 0; i < NUM_WAVES; ++i) {
    vec4 w = waves[i];
    float angle = dot(w.xy, p) + w.w;
    curv += -w.z * dot(w.xy, w.xy) * sin(angle);
  }
  // Short gravity-capillary surface lenses obeying the exact physical dispersion relation.
  vec2 k1 = vec2(15.5, 9.8);
  vec2 k2 = vec2(-22.5, 14.5);
  vec2 k3 = vec2(32.0, -17.5);
  vec2 k4 = vec2(-43.0, 25.0);
  float w1 = sqrt((G_SIM + SIGMA_SIM * dot(k1, k1)) * length(k1));
  float w2 = sqrt((G_SIM + SIGMA_SIM * dot(k2, k2)) * length(k2));
  float w3 = sqrt((G_SIM + SIGMA_SIM * dot(k3, k3)) * length(k3));
  float w4 = sqrt((G_SIM + SIGMA_SIM * dot(k4, k4)) * length(k4));
  curv += 0.24 * sin(dot(p, k1) - w1 * time + 0.6);
  curv += 0.19 * sin(dot(p, k2) - w2 * time + 2.1);
  curv += 0.14 * sin(dot(p, k3) - w3 * time + 3.9);
  curv += 0.09 * sin(dot(p, k4) - w4 * time + 1.2);
  return curv;
}

// Rigid camera roll, pitch, and gentle buoyant lateral sway apply uniformly to sky, horizon, and sea.
vec2 applyCameraRig(vec2 frame) {
  vec2 rel = (frame - vec2(0.5, scene.y)) * vec2(aspect, 1.0);
  float cr = cos(camera.y);
  float sr = sin(camera.y);
  vec2 rot = vec2(rel.x * cr - rel.y * sr, rel.x * sr + rel.y * cr);
  return vec2(0.5, scene.y) + rot / vec2(aspect, 1.0) + vec2(camera.w / aspect, camera.z);
}

vec2 invertCameraRig(vec2 world) {
  vec2 rel = (world - vec2(0.5, scene.y) - vec2(camera.w / aspect, camera.z)) * vec2(aspect, 1.0);
  float cr = cos(camera.y);
  float sr = sin(camera.y);
  vec2 rot = vec2(rel.x * cr + rel.y * sr, -rel.x * sr + rel.y * cr);
  return vec2(0.5, scene.y) + rot / vec2(aspect, 1.0);
}

float shaft(float offset, float width) {
  float r = offset / width;
  return exp(-r * r);
}

// Multi-octave organic fBM storm-cloud optical thickness drifting gently with wind integral.
float cloudDensity(vec2 skyPos) {
  float alt = clamp((0.35 - skyPos.y) / 0.35, 0.0, 1.0);
  float speed = mix(0.45, 1.15, alt * alt);
  float drift = atmosphere.x * 0.0028 * speed;
  vec2 p = vec2((skyPos.x - drift) * 5.2, skyPos.y * 9.5);
  return fbm2(p);
}

// Beer-Lambert transmittance through drifting storm cloud wisps (~0.85..1.16, centered near 1.0).
float cloudTransmittance(vec2 skyPos) {
  return exp(-0.42 * (cloudDensity(skyPos) - 0.50));
}

// Natural atmospheric color shift: thicker cloud veils cool subtly to slate-blue,
// clear storm openings warm very gently to silver-white (never yellow/green).
vec3 cloudColorShift(float trans) {
  return mix(vec3(0.93, 0.96, 1.03), vec3(1.03, 1.01, 0.99), clamp((trans - 0.84) / 0.32, 0.0, 1.0));
}

// Physically based GGX microfacet specular distribution for crisp liquid glints.
float ggxD(float ndh, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float d = (ndh * ndh) * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 0.0001);
}

// Refracted volumetric crepuscular rays and wave-focused optical caustic Jacobian.
// Traces backward via Snell's law (n = 1.333) to the true air-water entry point.
vec3 scattering(
  vec2 world,
  float depth,
  out float causticIntensity,
  out float causticMod,
  out float skyIrradiance
) {
  causticIntensity = 0.0;
  causticMod = 1.0;
  skyIrradiance = 1.0;
  if (depth <= 0.005) return vec3(0.0);

  float skyHeight = max(0.24, scene.y - source.y + 0.07);
  float dxFromSource = (world.x - source.x) * aspect;

  // First-order Snell entry on the mean surface, refined by local wave normal.
  float entryOffset = dxFromSource * skyHeight / (skyHeight + depth / 1.333);
  vec2 entryColony = vec2(entryOffset + (source.x - scene.x) * aspect, 0.0);
  vec3 entrySea = swell(entryColony);

  // Upward surface normal in (X, Z, +Y_down) is normalize(sea.yz, -1).
  vec3 normal = normalize(vec3(entrySea.yz, -1.0));
  vec3 incident = normalize(vec3(entryOffset, 0.14, skyHeight));
  vec3 ray = refract(incident, normal, 1.0 / 1.333);

  float entryX = dxFromSource - depth * (ray.x / max(ray.z, 0.25));
  float entryUVx = source.x + entryX / aspect;
  vec2 surfacePt = vec2((entryUVx - scene.x) * aspect, -0.05 * depth);

  // Couple each refracted ray to overhead drifting storm clouds.
  vec2 raySkyPos = vec2(clamp(source.x + entryX * 0.42 / aspect, 0.02, 0.98), source.y);
  skyIrradiance = cloudTransmittance(raySkyPos);
  float breakSkew = (cloudTransmittance(vec2(source.x + 0.045, source.y))
                   - cloudTransmittance(vec2(source.x - 0.045, source.y))) * 0.045;

  // Shadow cast by the opaque submerged zooid cluster, tracking horizontal surge
  // with a penumbra that softens naturally with water depth.
  vec2 liveShadow = shadow + pose.x / aspect;
  float penumbra = 0.022 + 0.068 * depth;
  float shadowEdge = max(liveShadow.x - entryUVx, entryUVx - liveShadow.y);
  float visibility = smoothstep(-0.010, penumbra, shadowEdge);

  // Optical caustic focusing Jacobian from analytical wave-surface curvature:
  // convex wave crests concentrate light into sharp bright curtains separated by darker troughs.
  float curv = swellCurvature(surfacePt);
  float focalParam = clamp(curv * (0.26 + 0.62 * depth), -0.62, 0.66);
  float focusGain = 1.0 / max(0.34, 1.0 - focalParam);
  float causticWave = smoothstep(0.75, 2.05, focusGain);

  // Fine drifting surface-wave caustic filaments gliding smoothly at serene slow-motion phase speed.
  float rippleCurtains =
      0.44 * pow(0.5 + 0.5 * sin(entryX * 22.0 - 2.1 * time + entrySea.y * 8.0), 3.0)
    + 0.34 * pow(0.5 + 0.5 * sin(entryX * 37.0 + 2.7 * time - entrySea.z * 6.0 + 1.7), 4.0)
    + 0.22 * pow(0.5 + 0.5 * sin(entryX * 61.0 - 3.6 * time + 0.9), 4.0);

  // Energy-conserving multiplicative modulation for the real photographed underwater sunbeams
  // (~0.84 in defocused wave troughs to ~1.24 on bright focused caustic sheets, mean ≈ 1.0).
  causticMod = clamp(0.84 + 0.28 * causticWave + 0.16 * rippleCurtains, 0.78, 1.32) * skyIrradiance;

  // Angular envelope strictly aligned to the photographed beam fan (dominant right fan + soft left fan;
  // zero artificial beam in the deep dark left abyss).
  float spread = skyHeight + depth * 0.74;
  float u = (entryX / spread) - breakSkew;
  float cloudGap =
      0.56 * shaft(u - 0.31, 0.14)
    + 0.36 * shaft(u - 0.49, 0.11)
    + 0.24 * shaft(u + 0.28, 0.13)
    + 0.14 * shaft(u - 0.14, 0.08);

  float path = depth / max(ray.z, 0.25);
  // Pelagic oceanic Beer-Lambert spectral absorption (red attenuates fastest, cyan-blue deepest).
  vec3 transmission = smoothstep(0.014, 0.085, depth) * exp(-vec3(6.8, 3.6, 2.4) * path);
  vec3 tint = vec3(0.048, 0.34, 0.62) * cloudColorShift(skyIrradiance);

  causticIntensity = visibility * skyIrradiance * (0.30 + 1.05 * causticWave) * (0.40 + 0.90 * rippleCurtains)
                   * exp(-2.7 * path) * smoothstep(0.008, 0.065, depth);

  // Subtle additive volumetric shimmer on top of the modulated photographed sunbeams
  // (balanced so dark abyssal water stays deeply velvety and never looks washed out).
  float curtain = cloudGap * skyIrradiance * (0.18 + 0.68 * causticWave + 0.44 * rippleCurtains);
  return tint * curtain * 0.15 * visibility * transmission * scene.w;
}
