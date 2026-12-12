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

  // Focal plane of the Physalia colony is at z = 1.0.
  float z = 0.38 + 1.92 * pow(randomValue(1u), 0.72);
  float grain = randomValue(2u);
  float phase = 6.2831853 * randomValue(3u);
  bool air = randomValue(4u) < 0.06;
  float radius = air ? (0.42 + 0.78 * grain * grain) : (0.34 + 0.92 * grain * grain);

  // Buoyant micro-bubbles rise faster; organic marine snow settles slowly.
  float settling = air ? -0.022 : 0.0014;
  float speed = settling * radius * radius + 0.00065 * (randomValue(5u) - 0.5);
  float depthSpan = air ? 0.58 : 0.84;
  float depth = depthSpan * fract(randomValue(6u) + speed * time / (depthSpan * z)) - 0.04;
  float worldDepth = max(0.0, depth * z);

  // Depth-stratified horizontal drift: stronger surface wind/Stokes shear near top, calm below.
  float shearDrift = 0.0018 + 0.0046 * exp(-3.4 * worldDepth) + 0.0012 * (randomValue(7u) - 0.5);
  float x = 1.18 * fract(randomValue(8u) + time * shearDrift / (1.18 * z)) - 0.09;

  // Deep-water circular orbital motion with correct phase & sign (forward at wave crest).
  float worldX = (x - scene.x) * aspect * z;
  vec3 motion = vec3(0.0);
  for (int i = 0; i < NUM_WAVES; ++i) {
    vec4 w = waves[i];
    float k = length(w.xy);
    float angle = dot(w.xy, vec2(worldX, z - 1.0)) + w.w;
    float orbit = w.z * exp(-k * worldDepth);
    // +y is downward (crest at sin = -1); horizontal displacement is -cos(angle) along +k.
    motion += orbit * vec3(-(w.xy / k) * cos(angle), sin(angle));
  }

  // Rising micro-bubbles wobble gently in a helical path due to wake vortex shedding.
  if (air) {
    float wobble = 0.0032 * radius * sin(2.6 * time + phase + worldDepth * 14.0);
    motion.x += wobble;
  } else {
    // Subtle deep eddy advection synchronized with subsurface flow.
    motion.x += 0.0020 / 0.37 * (cos(4.4 * worldDepth) - cos(0.37 * time + 4.4 * worldDepth));
  }

  // Perspective projection with depth-dependent camera vertical bob parallax.
  float denom = max(0.22, z + motion.y);
  vec2 worldPos = vec2(scene.x, scene.y)
                + vec2(worldX + motion.x, worldDepth + motion.z - camera.x)
                / (vec2(aspect, 1.0) * denom);

  // Apply inverse rigid camera roll & pitch so particles stay locked to the water column.
  vec2 frame = invertCameraRig(worldPos);
  uv = (frame - 0.5) / crop + 0.5;
  gl_Position = vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);

  // Compute exact wavy waterline at this particle's horizontal position to prevent
  // any particle from ever emerging above the air-water interface.
  vec3 sea = swell(vec2((worldPos.x - scene.x) * aspect, clamp(z - 1.0, -0.35, 0.35)));
  float surfaceY = lineHeight(worldPos.x) / 941.0 + sea.x;
  float belowSurface = worldPos.y - surfaceY;

  // Circle of confusion & energy conservation across focal depth.
  float px = heightPx / 941.0;
  float size = radius * px / z;
  float blur = 2.35 * px * abs(1.0 - 1.0 / z);
  float width = sqrt(size * size + blur * blur + 0.28);
  gl_PointSize = clamp(4.6 * width, 1.0, maxPointSize);
  float focus = (size * size) / (width * width);
  float bokeh = clamp(blur / max(width, 0.001), 0.0, 1.0);
  optics = vec4(focus, air ? 1.0 : 0.0, phase + (0.16 + 0.32 * grain) * time + motion.x * 24.0, bokeh);

  // Illuminate each particle with live refracted volumetric scattering + caustic curtains
  // coupled to the overhead drifting storm-cloud break.
  float caustic = 0.0;
  float skyIrrad = 1.0;
  vec3 direct = scattering(worldPos, max(0.0, belowSurface), caustic, skyIrrad);
  vec3 ambient = mix(vec3(0.025, 0.04, 0.05), vec3(0.022, 0.068, 0.12), scene.w)
               * mix(1.0, skyIrrad, 0.35);

  // Depth-projected colony occlusion for particles behind the focal plane, tracking surge.
  vec2 liveShadow = shadow + pose.x / aspect;
  float edge = max(liveShadow.x - worldPos.x, worldPos.x - liveShadow.y);
  float occlusion = mix(1.0, smoothstep(-0.02, 0.05, edge), smoothstep(0.88, 1.12, z));

  // Strictly clip at the wavy surface and fade gently toward the abyssal floor.
  float fade = smoothstep(0.012, 0.065, belowSurface) * (1.0 - smoothstep(0.56, 0.74, depth));
  float attenuation = exp(-0.44 * z - 2.3 * max(belowSurface, 0.0));

  // Tumbling marine snow flocculates flash briefly as they catch overhead sunbeams.
  float tumble = 0.76 + 0.24 * cos(2.0 * optics.z + 6.0 * sea.y);
  float exposure = mix(0.42, 1.0, smoothstep(0.24, 0.60, worldPos.x));
  float causticBoost = 1.0 + (air ? 2.4 : 1.9) * caustic;

  vec3 linRadiance = (ambient * causticBoost + 7.5 * direct)
                   * attenuation * fade * occlusion * exposure * focus * tumble
                   * (air ? 4.4 : 3.2);
  // Convert particle radiance to display sRGB for smooth screen blending onto the sRGB frame.
  radiance = toSrgb(linRadiance);
}
