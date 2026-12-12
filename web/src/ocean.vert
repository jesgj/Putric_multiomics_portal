uniform float heightPx;
uniform float maxPointSize;
out vec2 uv;
flat out vec3 radiance;
flat out vec4 optics; // focus, isBubble, orientationPhase, bokehFactor

// Stable deterministic PRNG per particle without per-frame CPU uploads.
float randomValue(uint seed) {
  uint n = uint(gl_VertexID) * 747796405u + seed * 2891336453u;
  n = ((n >> ((n >> 28u) + 4u)) ^ n) * 277803737u;
  return float((n >> 22u) ^ n) / 4294967296.0;
}

void main() {
  if (!particles) {
    vec2 p = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
    uv = vec2(p.x, 1.0 - p.y);
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
    return;
  }

  float grain = randomValue(2u);
  float phase = 6.2831853 * randomValue(3u);

  // Two physically distinct oceanic populations:
  // 1) Surface-entrained micro-bubbles (12%): strictly in the upper wave entrainment layer,
  //    concentrated near rolling crests and the Physalia hull wake, rising gently back to surface.
  // 2) Pelagic marine snow & planktonic dust (88%): power-law size distribution (mostly crisp
  //    1-2px specks like real underwater macro/split-shot photography, illuminated by sunbeams).
  bool air = randomValue(4u) < 0.12;

  // Focal plane of the Physalia colony is at z = 1.0.
  float z = air
    ? (0.58 + 1.05 * pow(randomValue(1u), 0.90))
    : (0.48 + 1.78 * pow(randomValue(1u), 0.78));

  // Realistic heavy-tailed power-law size distribution: fine planktonic dust dominates,
  // with only rare larger organic flocculates.
  float radius = air
    ? (0.28 + 0.52 * grain * grain)
    : (0.20 + 0.72 * grain * grain * grain);

  float settling = air ? -0.011 : 0.00075;
  float speed = settling * (0.45 + radius * radius) + 0.00028 * (randomValue(5u) - 0.5);

  // Micro-bubbles strictly exist in the upper wave-entrainment zone (never in the deep abyss).
  float depthSpan = air ? 0.145 : 0.80;
  float depthRaw = fract(randomValue(6u) + speed * time / (depthSpan * z));
  float depth = air
    ? (depthSpan * pow(depthRaw, 1.35) - 0.010)
    : (depthSpan * depthRaw - 0.025);
  float worldDepth = max(0.0, depth * z);

  // Depth-stratified horizontal drift: stronger surface wind/Stokes shear near top, calm below.
  float shearDrift = 0.00095 + 0.0026 * exp(-3.6 * worldDepth) + 0.0006 * (randomValue(7u) - 0.5);
  float xSeed = randomValue(8u);
  // Bias plankton distribution slightly toward the sunlit water column around and right of the colony,
  // matching the photographic particle density in physalia-blue.webp.
  float xBase = air ? mix(xSeed, 0.52 + 0.44 * xSeed, 0.45) : mix(xSeed, 0.40 + 0.58 * xSeed, 0.42);
  float x = 1.16 * fract(xBase + time * shearDrift / (1.16 * z)) - 0.08;

  // Deep-water 8-mode circular orbital motion with exact phase & depth attenuation.
  float worldX = (x - scene.x) * aspect * z;
  vec3 motion = vec3(0.0);
  for (int i = 0; i < NUM_WAVES; ++i) {
    vec4 w = waves[i];
    float k = length(w.xy);
    float angle = dot(w.xy, vec2(worldX, z - 1.0)) + w.w;
    float orbit = w.z * exp(-k * worldDepth);
    motion += orbit * vec3(-(w.xy / k) * cos(angle), sin(angle));
  }

  // Rising micro-bubbles wobble gently in a helical path due to wake vortex shedding.
  if (air) {
    float wobble = 0.0020 * radius * sin(1.7 * time + phase + worldDepth * 16.0);
    motion.x += wobble;
  } else {
    motion.x += 0.0018 * sin(0.25 * time + 4.4 * worldDepth + phase) * exp(-1.2 * worldDepth);
  }

  // Perspective projection with depth-dependent camera vertical bob parallax.
  float denom = max(0.24, z + motion.y);
  vec2 worldPos = vec2(scene.x, scene.y)
                + vec2(worldX + motion.x, worldDepth + motion.z - camera.x)
                / (vec2(aspect, 1.0) * denom);

  // Apply inverse rigid camera rig so particles stay locked to the water column.
  vec2 frame = invertCameraRig(worldPos);
  uv = (frame - 0.5) / crop + 0.5;
  gl_Position = vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);

  // Exact wavy waterline at this particle's horizontal position so none ever float in air.
  vec3 sea = swell(vec2((worldPos.x - scene.x) * aspect, clamp(z - 1.0, -0.35, 0.35)));
  float surfaceY = lineHeight(worldPos.x) / 941.0 + sea.x;
  float belowSurface = worldPos.y - surfaceY;

  // Circle of confusion & strict energy conservation across focal depth.
  float px = heightPx / 941.0;
  float size = radius * px / z;
  float blur = 1.95 * px * abs(1.0 - 1.0 / z);
  float width = sqrt(size * size + blur * blur + 0.22);
  gl_PointSize = clamp(3.8 * width, 1.0, maxPointSize);
  float focus = (size * size) / (width * width);
  float bokeh = clamp(blur / max(width, 0.001), 0.0, 1.0);
  optics = vec4(focus, air ? 1.0 : 0.0, phase + (0.14 + 0.28 * grain) * time + motion.x * 22.0, bokeh);

  // Illuminate each particle strictly via physical refracted volumetric light + caustics.
  float caustic = 0.0;
  float causticMod = 1.0;
  float skyIrrad = 1.0;
  vec3 direct = scattering(worldPos, max(0.0, belowSurface), caustic, causticMod, skyIrrad);

  // Deep-water Beer-Lambert spectral absorption: red vanishes rapidly, leaving natural pelagic teal-cyan.
  vec3 waterTint = exp(-vec3(5.8, 2.7, 1.7) * max(belowSurface, 0.0)) * exp(-0.52 * z);

  // Natural downwelling skylight fades strongly in the dark left abyssal shadow so
  // particles NEVER look like fake white polka-dots floating in pitch-black water.
  float sunlitColumn = smoothstep(0.32, 0.72, worldPos.x);
  float surfaceGlow = exp(-9.0 * max(belowSurface, 0.0));
  vec3 ambient = vec3(0.010, 0.044, 0.078) * mix(0.18, 1.0, sunlitColumn)
               * (0.35 + 0.95 * surfaceGlow) * mix(1.0, skyIrrad, 0.40);

  // Depth-projected colony occlusion for particles behind the focal plane, tracking surge.
  vec2 liveShadow = shadow + pose.x / aspect;
  float edge = max(liveShadow.x - worldPos.x, worldPos.x - liveShadow.y);
  float occlusion = mix(1.0, smoothstep(-0.02, 0.05, edge), smoothstep(0.88, 1.12, z));

  // Strictly clip at the wavy surface and fade gently toward the abyssal floor.
  float fade = air
    ? (smoothstep(0.006, 0.022, belowSurface) * (1.0 - smoothstep(0.085, 0.140, depth)))
    : (smoothstep(0.010, 0.055, belowSurface) * (1.0 - smoothstep(0.55, 0.78, depth)));

  // Tumbling organic flocculates catch brief micro-glints as they cross focused caustic curtains.
  float tumble = 0.72 + 0.28 * cos(2.0 * optics.z + 7.0 * sea.y);
  float causticSpark = 1.0 + (air ? 3.2 : 2.6) * caustic;

  // Strongly damp out-of-focus bokeh brightness (inverse-area energy conservation + soft cap)
  // so out-of-focus foreground motes are whisper-subtle photographic depth cues, never flat discs.
  float bokehEnergy = mix(0.28, 1.0, focus);

  vec3 linRadiance = (ambient * causticSpark + (air ? 6.5 : 8.5) * direct)
                   * waterTint * fade * occlusion * focus * bokehEnergy * tumble
                   * (air ? 3.6 : 2.45);

  // Convert particle radiance to display sRGB for smooth screen blending onto the sRGB frame.
  radiance = toSrgb(linRadiance);
}
