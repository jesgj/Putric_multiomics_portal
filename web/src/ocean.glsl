#version 300 es
precision highp float;

uniform float time;
uniform vec4 scene;      // centre x, waterline y, half length, daylight
uniform vec2 shadow;     // submerged opaque zooid cluster horizontal extent
uniform vec2 source;     // bright cloud-gap light source UV
uniform bool particles;

const float crop = 0.955;
const float aspect = 1672.0 / 941.0;
const int NUM_WAVES = 6;

uniform vec4 waves[NUM_WAVES]; // (kx, kz, amplitude, phase - omega*time)
uniform vec4 pose;             // surge, heave, pitch, elastic bladder flex
uniform vec3 camera;           // bob parallax, rigid roll, rigid pitch
uniform vec4 atmosphere;       // integrated cloud travel, wind gust, wind speed, reserved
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

// Exact sRGB <-> linear light conversions with gentle filmic highlight shoulder.
vec3 toLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(hi, lo, lessThanEqual(c, vec3(0.04045)));
}

vec3 toSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  vec3 rolled = c / (1.0 + max(c - 0.85, vec3(0.0)) * 0.45);
  vec3 lo = rolled * 12.92;
  vec3 hi = 1.055 * pow(rolled, vec3(1.0 / 2.4)) - 0.055;
  return clamp(mix(hi, lo, lessThanEqual(rolled, vec3(0.0031308))), 0.0, 1.0);
}

// Directional gravity wave elevation and slope. Screen +y is downward (crest < 0).
vec3 swell(vec2 p) {
  vec3 sea = vec3(0.0);
  for (int i = 0; i < NUM_WAVES; ++i) {
    vec4 w = waves[i];
    float angle = dot(w.xy, p) + w.w;
    sea += w.z * vec3(sin(angle), w.xy * cos(angle));
  }
  return sea;
}

// Analytical surface curvature at the refracted air-water entry point.
// Positive d2(eta)/dx2 (with +y downward) corresponds to a convex crest focusing light.
float swellCurvature(vec2 p) {
  float curv = 0.0;
  for (int i = 0; i < NUM_WAVES; ++i) {
    vec4 w = waves[i];
    float angle = dot(w.xy, p) + w.w;
    curv += -w.z * dot(w.xy, w.xy) * sin(angle);
  }
  // Short gravity-capillary surface lenses that split sunlight into moving caustic curtains.
  curv += 0.24 * sin(dot(p, vec2(17.5, 11.2)) - 4.7 * time + 0.6);
  curv += 0.19 * sin(dot(p, vec2(-23.0, 16.4)) - 5.6 * time + 2.1);
  curv += 0.14 * sin(dot(p, vec2(34.0, -19.5)) - 6.9 * time + 3.9);
  curv += 0.10 * sin(dot(p, vec2(-44.0, 27.0)) - 8.2 * time + 1.2);
  return curv;
}

// Rigid camera roll and pitch rotate/shift sky, horizon, and water together (no horizon seam).
vec2 applyCameraRig(vec2 frame) {
  vec2 rel = (frame - vec2(0.5, scene.y)) * vec2(aspect, 1.0);
  float cr = cos(camera.y);
  float sr = sin(camera.y);
  vec2 rot = vec2(rel.x * cr - rel.y * sr, rel.x * sr + rel.y * cr);
  return vec2(0.5, scene.y) + rot / vec2(aspect, 1.0) + vec2(0.0, camera.z);
}

vec2 invertCameraRig(vec2 world) {
  vec2 rel = (world - vec2(0.5, scene.y) - vec2(0.0, camera.z)) * vec2(aspect, 1.0);
  float cr = cos(camera.y);
  float sr = sin(camera.y);
  vec2 rot = vec2(rel.x * cr + rel.y * sr, -rel.x * sr + rel.y * cr);
  return vec2(0.5, scene.y) + rot / vec2(aspect, 1.0);
}

float shaft(float offset, float width) {
  float r = offset / width;
  return exp(-r * r);
}

// Multi-scale advected cloud optical thickness traveling left-to-right with the shared
// oceanic wind integral `atmosphere.x` (non-repeating incommensurate cloud wisps).
float cloudDensity(vec2 skyPos) {
  float alt = clamp((0.34 - skyPos.y) / 0.34, 0.0, 1.0);
  float speed = mix(0.45, 1.15, alt * alt);
  float drift = atmosphere.x * 0.0031 * speed;
  vec2 p = vec2(skyPos.x - drift, skyPos.y * 1.45);
  float w1 = 0.5 + 0.5 * sin(p.x * 13.5 + p.y * 7.2 + 0.4 * sin(p.x * 5.3 - p.y * 9.1));
  float w2 = 0.5 + 0.5 * sin(p.x * 23.0 - p.y * 11.8 + 1.7 + 0.5 * cos(p.x * 8.7 + p.y * 6.4));
  float w3 = 0.5 + 0.5 * sin(p.x * 41.0 + p.y * 19.0 + 3.1);
  return 0.52 * w1 + 0.33 * w2 + 0.15 * w3;
}

// Beer-Lambert atmospheric transmittance through drifting storm wisps:
// ~0.78 when a dense cloud wisp crosses the sun break, ~1.24 in clear openings (mean ~1.0).
float cloudTransmittance(vec2 skyPos) {
  return exp(-0.58 * (cloudDensity(skyPos) - 0.50));
}

// Subtle Mie-scattering color temperature shift: thicker cloud veils cool toward slate-blue,
// clear sun openings warm slightly toward silver-ivory.
vec3 cloudColorShift(float trans) {
  return mix(vec3(0.88, 0.93, 1.04), vec3(1.05, 1.01, 0.96), clamp((trans - 0.78) / 0.44, 0.0, 1.0));
}

// Refracted volumetric crepuscular rays and wave-focused caustic sheets in linear light.
// Traces backward from underwater point `world` to the true air-water entry point and sky break.
vec3 scattering(vec2 world, float depth, out float causticIntensity, out float skyIrradiance) {
  causticIntensity = 0.0;
  skyIrradiance = 1.0;
  if (depth <= 0.005) return vec3(0.0);

  float skyHeight = max(0.24, scene.y - source.y + 0.07);
  float dxFromSource = (world.x - source.x) * aspect;

  // First-order Snell entry point on the mean surface, then refine using local wave normal.
  float entryOffset = dxFromSource * skyHeight / (skyHeight + depth / 1.333);
  vec2 entryColony = vec2(entryOffset + (source.x - scene.x) * aspect, 0.0);
  vec3 entrySea = swell(entryColony);

  // Upward surface normal in (X, Z, +Y_down) coordinates is normalize(sea.yz, -1).
  vec3 normal = normalize(vec3(entrySea.yz, -1.0));
  vec3 incident = normalize(vec3(entryOffset, 0.14, skyHeight));
  vec3 ray = refract(incident, normal, 1.0 / 1.333);

  // Exact refracted surface entry coordinate where this light ray crossed the waves.
  float entryX = dxFromSource - depth * (ray.x / max(ray.z, 0.25));
  float entryUVx = source.x + entryX / aspect;
  vec2 surfacePt = vec2((entryUVx - scene.x) * aspect, -0.05 * depth);

  // Trace each ray up into the drifting storm-cloud deck: as clouds pass left-to-right across
  // the sky break, their shadows sweep naturally from the left shafts to the right shafts.
  vec2 raySkyPos = vec2(clamp(source.x + entryX * 0.42 / aspect, 0.02, 0.98), source.y);
  skyIrradiance = cloudTransmittance(raySkyPos);
  // Slight angular centroid shift of the sun break as cloud edges pass across it.
  float breakSkew = (cloudTransmittance(vec2(source.x + 0.045, source.y))
                   - cloudTransmittance(vec2(source.x - 0.045, source.y))) * 0.055;

  // Shadow cast by the opaque submerged zooid cluster, tracking horizontal colony surge
  // and projected along the refracted ray with a penumbra that softens naturally with depth.
  vec2 liveShadow = shadow + pose.x / aspect;
  float penumbra = 0.024 + 0.068 * depth;
  float shadowEdge = max(liveShadow.x - entryUVx, entryUVx - liveShadow.y);
  float visibility = smoothstep(-0.008, penumbra, shadowEdge);

  // Wave-lens caustic focusing: convex wave crests concentrate light into bright curtains.
  float curv = swellCurvature(surfacePt);
  float focusGain = 1.0 / max(0.42, 1.0 - clamp(curv * (0.28 + 0.55 * depth), -0.55, 0.58));
  float causticWave = smoothstep(0.68, 1.75, focusGain);

  // Natural angular light envelope matching the storm-cloud break above the colony.
  float spread = skyHeight + depth * 0.78;
  float u = (entryX / spread) - breakSkew;
  float cloudGap =
      0.50 * shaft(u - 0.34, 0.15)
    + 0.34 * shaft(u - 0.52, 0.11)
    + 0.26 * shaft(u + 0.30, 0.16)
    + 0.15 * shaft(u + 0.54, 0.13)
    + 0.16 * shaft(u - 0.16, 0.09);

  // Fine drifting surface-wave shafts modulated by the local curvature lens.
  float rippleCurtains =
      0.42 * pow(0.5 + 0.5 * sin(entryX * 26.0 - 2.6 * time + entrySea.y * 8.0), 3.0)
    + 0.34 * pow(0.5 + 0.5 * sin(entryX * 43.0 + 3.4 * time - entrySea.z * 6.0 + 1.7), 4.0)
    + 0.24 * pow(0.5 + 0.5 * sin(entryX * 71.0 - 4.8 * time + 0.9), 4.0);

  float path = depth / max(ray.z, 0.25);
  // Pelagic oceanic Beer-Lambert spectral absorption (red attenuates fastest, cyan-blue deepest).
  vec3 transmission = smoothstep(0.015, 0.085, depth) * exp(-vec3(6.8, 3.6, 2.4) * path);
  vec3 tint = mix(vec3(0.42, 0.34, 0.20), vec3(0.055, 0.36, 0.64), scene.w)
            * cloudColorShift(skyIrradiance);

  causticIntensity = visibility * skyIrradiance * (0.35 + 0.95 * causticWave) * (0.45 + 0.85 * rippleCurtains)
                   * exp(-2.8 * path) * smoothstep(0.01, 0.07, depth);

  float curtain = cloudGap * skyIrradiance * (0.38 + 0.72 * causticWave + 0.55 * rippleCurtains);
  return tint * curtain * 0.22 * visibility * transmission * scene.w;
}
