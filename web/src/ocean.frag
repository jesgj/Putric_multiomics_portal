uniform sampler2D photo;
uniform vec2 skyLimits;
in vec2 uv;
flat in vec3 radiance;
flat in vec4 optics; // focus, isBubble, orientationPhase, bokehFactor
out vec4 pixel;

uniform vec4 crest;      // ellipse enclosing the raised portion of the sail
uniform vec4 bladder;    // ellipse enclosing the lower float
uniform float contactLine[9];
uniform vec2 tips;
uniform vec2 trail[25];

// Gravity-capillary dispersion consistent with swell.js (G_EFF = 1.25, SIGMA_EFF = 4.5e-5).
vec3 wave(vec2 p, vec2 k, float amplitude, float phase) {
  float kLen = length(k);
  float omega = sqrt((1.25 + 0.000045 * dot(k, k)) * kLen);
  float angle = dot(k, p) - omega * time + phase;
  return amplitude * vec3(sin(angle), k * cos(angle));
}

// Perspective-layered cloud drift in rigid camera coordinates (subtle stride avoids ghosting).
vec3 sky(vec2 p, float mask) {
  float a = fract(time / 34.0);
  float b = fract(a + 0.5);
  float altitude = clamp((scene.y - p.y) / max(scene.y, 0.01), 0.0, 1.0);
  // Higher overhead clouds travel slightly faster than distant horizon banks.
  float layerSpeed = mix(0.45, 1.15, altitude * altitude);
  vec2 wind = vec2((0.032 + 0.009 * sin(11.0 * p.y)) * layerSpeed, -0.0035 * layerSpeed) * mask;
  vec3 sampleA = toLinear(texture(photo, p - (a - 0.5) * wind).rgb);
  vec3 sampleB = toLinear(texture(photo, p - (b - 0.5) * wind).rgb);
  float blend = smoothstep(0.0, 1.0, abs(2.0 * a - 1.0));
  return mix(sampleA, sampleB, blend);
}

float outsideFloat(vec2 point, vec4 ellipse) {
  return smoothstep(0.96, 1.18, length((point - ellipse.xy) / ellipse.zw));
}

// Air-water interface optics in linear light: capillary waves, Fresnel reflection,
// Snell's window underside TIR, subtle meniscus chromatic dispersion, and glints.
vec3 interfaceLight(vec2 q, vec3 sea, float relativeHeight) {
  vec2 size = vec2(1672.0, 941.0);
  vec2 px = q * size;
  float edge = lineHeight(q.x);
  float along = clamp((px.x - tips.x) / (tips.y - tips.x), 0.0, 1.0);
  int i = min(7, int(8.0 * along));
  float base = mix(contactLine[i], contactLine[i + 1], 8.0 * along - float(i));
  float span = smoothstep(tips.x - 5.0, tips.x + 9.0, px.x)
             * (1.0 - smoothstep(tips.y - 9.0, tips.y + 5.0, px.x));

  float distanceToLip = px.y - edge;
  // Perspective foreshortening across the receding surface ribbon toward the horizon.
  float surfaceDist = distanceToLip < 0.0
    ? -0.0042 * (-distanceToLip) * (1.0 + 0.022 * (-distanceToLip))
    : 0.0038 * distanceToLip;
  vec2 pos = vec2(q.x * aspect, surfaceDist);
  // Gentle wave-on-wave phase advection by the underlying swell.
  pos.x += 0.0028 * sin(dot(pos, vec2(11.0, 15.0)) - 1.45 * time);

  // 7-octave directional gravity-capillary spectrum.
  vec3 ripple = wave(pos, vec2(22.0, 15.0), 0.00145, 0.9)
              + wave(pos, vec2(-38.0, 27.0), 0.00072, 2.1)
              + wave(pos, vec2(68.0, 44.0), 0.00032, 0.4)
              + wave(pos, vec2(-108.0, 96.0), 0.00016, 3.6)
              + wave(pos, vec2(158.0, 78.0), 0.000095, 1.5)
              + wave(pos, vec2(-215.0, 132.0), 0.000055, 4.9)
              + wave(pos, vec2(280.0, -95.0), 0.000032, 2.7);

  float pin = mix(1.0, smoothstep(0.0, max(5.0, edge - base), px.y - base), span);
  float nearEdge = 1.0 - smoothstep(6.0, 44.0, abs(distanceToLip));

  // Constrain relative lip motion where the exposed ribbon between float and dome is thin.
  float travel = min(5.5, max(1.2, 0.24 * (edge - base)));
  float offset = travel * tanh((relativeHeight + ripple.x) * 941.0 / travel) * nearEdge * pin;
  float depth = px.y - edge - offset;

  // Corrected upward surface normal in (X, Z, UP) coordinates: +sea.yz aligns front faces toward camera.
  vec3 n = normalize(vec3(sea.yz + ripple.yz, 1.0));
  vec3 eye = normalize(vec3((0.5 - q.x) * 0.35, -1.0, 0.14));
  float cosTheta = clamp(dot(eye, n), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 5.0);

  vec2 samplePx = px - vec2(0.0, offset);
  float exposed = smoothstep(0.0, 6.0, -depth) * nearEdge * pin;
  samplePx.x += exposed * (ripple.y * 32.0 + sea.y * 14.0);

  // Submerged side of the dome-port meniscus refracts the underlying water with subtle dispersion.
  float below = smoothstep(0.0, 4.5, depth) * (1.0 - smoothstep(6.5, 25.0, depth));
  vec2 refractShift = vec2(-n.x * 18.0, -n.y * 10.0) * below;
  vec2 baseSample = samplePx + refractShift;
  vec2 disp = refractShift * 0.045;
  vec3 color = vec3(
    texture(photo, (baseSample - disp) / size).r,
    texture(photo, baseSample / size).g,
    texture(photo, (baseSample + disp) / size).b
  );
  color = toLinear(color);

  // Compressed, wave-broken Fresnel reflection of the translucent sail & storm sky.
  float mirror = mix(edge - 24.0, base, span);
  vec2 reflected = vec2(px.x - 80.0 * n.x, mirror - abs(px.y - mirror) * 1.55 - 7.0 - 72.0 * n.y);
  vec3 reflection = toLinear(texture(photo, reflected / size).rgb);
  float sparkle = smoothstep(-0.04, 0.09, -n.y);
  color = mix(color, reflection, exposed * fresnel * (0.11 + 0.24 * sparkle));

  // Underside Total Internal Reflection (Snell's window silvery-cyan sheen along submerged wave lip).
  float tirZone = smoothstep(0.0, 3.0, depth) * (1.0 - smoothstep(4.0, 14.0, depth));
  float tirGlint = smoothstep(-0.03, 0.08, n.y) * tirZone;
  vec3 underGlow = vec3(0.09, 0.26, 0.42);
  color += underGlow * tirGlint * (0.16 + 0.20 * fresnel);

  // Wet meniscus climbing both tips of the pneumatophore, tinted by the local sky temperature.
  float endDistance = min(abs(px.x - tips.x), abs(px.x - tips.y));
  float rim = px.y - base + 3.0 * exp(-endDistance * 0.16);
  float highlight = span * shaft(rim, 1.55) * (0.045 + 0.20 * sparkle);
  vec3 skyLight = toLinear(texture(photo, vec2(clamp(q.x - 0.06 * n.x, 0.02, 0.98), max(0.03, source.y + 0.05))).rgb);
  color += (skyLight + vec3(0.04, 0.07, 0.10)) * highlight * (1.0 - color * 0.7);

  // Specular sun/cloud-gap glints on facets tilted toward the sky break.
  vec3 toLight = normalize(vec3((source.x - q.x) * aspect, 0.72, 0.34));
  vec3 halfVec = normalize(eye + toLight);
  float specAlign = clamp(dot(n, halfVec), 0.0, 1.0);
  float glint = pow(specAlign, 46.0);
  float bright = smoothstep(0.08, 0.65, color.b);
  color += skyLight * glint * (0.55 * exposed * bright + 0.22 * shaft(depth, 2.2));

  // Thin dark refractive shadow band right under the dome meniscus.
  color *= 1.0 - 0.14 * shaft(depth - 2.8, 2.8);
  return color;
}

// Photographic point-spread function: sharp tumbling marine snow & specular crescent
// micro-bubbles in focus, transitioning to soft circular lens bokeh out of focus.
vec3 particleLight() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  float focus = optics.x;
  float bokeh = optics.w;

  // Out-of-focus wide-angle lens aperture disc with subtle spherical-aberration rim.
  float disc = (1.0 - smoothstep(0.58, 0.96, r)) * (0.82 + 0.26 * exp(-18.0 * (r - 0.60) * (r - 0.60)));
  float sharp = exp(-4.8 * r * r);
  float profile = mix(sharp, disc, bokeh * 0.78);

  if (optics.y > 0.5) {
    // In-focus micro-bubble: dark refractive center, bright rim, top crescent facing light.
    float rim = shaft(r - 0.50, 0.18);
    float glint = exp(-28.0 * dot(p - vec2(0.14, -0.38), p - vec2(0.14, -0.38)));
    profile = mix(profile, 0.42 * rim + 1.05 * glint, focus);
  } else {
    // Organic marine snow flocculate: gently elongated and tumbling in 3D flow.
    vec2 axis = vec2(cos(optics.z), sin(optics.z));
    float stretch = dot(p, axis);
    profile *= mix(1.0, exp(-3.8 * stretch * stretch), focus);
  }

  return radiance * profile * (1.0 - smoothstep(0.78, 1.0, r));
}

void main() {
  if (particles) {
    pixel = vec4(particleLight(), 0.0);
    return;
  }

  vec2 pivot = scene.xy;
  vec2 frame = (uv - 0.5) * crop + 0.5;

  // Rigid camera roll & pitch apply uniformly to sky, horizon, and ocean (zero horizon seam).
  vec2 camWorld = applyCameraRig(frame);

  // Depth-dependent vertical bob parallax: 0 at distant sky/horizon, full in water & foreground.
  float bobWeight = smoothstep(0.322, 0.384, camWorld.y);
  vec2 p = camWorld + vec2(0.0, camera.x * bobWeight);

  vec2 rel = vec2((p.x - pivot.x) * aspect, p.y - pivot.y);
  vec2 shifted = rel - pose.xy;

  // Exact 2D inverse rotation for the floating colony.
  float cp = cos(pose.z);
  float sp = sin(pose.z);
  vec2 local = vec2(shifted.x * cp + shifted.y * sp, -shifted.x * sp + shifted.y * cp);

  float offshore = smoothstep(scene.z * aspect, scene.z * aspect + 0.135, abs(shifted.x));
  vec3 sea = swell(vec2(shifted.x, 0.0));
  float rigid = pose.y + shifted.x * sp;
  float contact = mix(rigid, sea.x, offshore);
  float h = rel.y - contact;

  // Subtle organic hydrostatic/wind flexing on the thin gas-filled pneumatophore crest.
  float sailHeight = clamp(-local.y / 0.14, 0.0, 1.0);
  float flexMask = (1.0 - offshore) * sailHeight * sailHeight * (1.0 - smoothstep(0.14, 0.22, -local.y));
  local.x -= pose.w * flexMask * 0.42;
  local.y += pose.w * flexMask * 0.12 * clamp(local.x / 0.22, -1.0, 1.0);

  float surface = 1.0 - smoothstep(0.032, 0.135, abs(h));
  float body = (1.0 - offshore) * (1.0 - smoothstep(0.155, 0.24, -h)) * (1.0 - smoothstep(0.065, 0.175, h));

  vec2 qRigid = pivot + local / vec2(aspect, 1.0);
  vec2 qWater = vec2(p.x, p.y - contact * surface);
  vec2 q = mix(qWater, qRigid, body);

  // Small anterior zooid tuft under the left nose rides with the float + delicate local sway.
  if (h > 0.004 && h < 0.065 && shifted.x > -0.26 && shifted.x < -0.155) {
    float tuftMask = (1.0 - smoothstep(0.025, 0.052, abs(shifted.x + 0.212)))
                   * smoothstep(0.004, 0.018, h) * (1.0 - smoothstep(0.040, 0.065, h));
    float tuftSway = 0.0022 * sin(1.8 * time + h * 32.0 + sea.y * 8.0);
    q.x -= tuftMask * tuftSway / aspect;
  }

  // Depth-tapered deformation mask for the main zooid cluster & slender fishing tentacle:
  // wide across the clustered gonodendra (h < 0.18), tightly tapered around the 5px filament below
  // so the swaying tentacle never bends the ocean background or sunbeams behind it.
  float sDepth = clamp((rel.y - trail[0].y) / 0.59, 0.0, 1.0);
  if (h > 0.008 && sDepth < 0.995) {
    float index = clamp(sDepth * 24.0, 0.0, 23.9999);
    int ti = int(index);
    vec2 shift = mix(trail[ti], trail[ti + 1], fract(index));

    // Smoothly shift mask center from cluster centroid (-0.056) to filament (-0.074),
    // tracking the deformed position so the filament never clips its own mask.
    float taper = smoothstep(0.16, 0.34, sDepth);
    float centerX = mix(-0.056, -0.074, taper) + shift.x;
    float innerW = mix(0.072, 0.018, taper);
    float outerW = mix(0.112, 0.048, taper);
    float dist = abs(rel.x - centerX);

    if (dist < outerW) {
      float mask = (1.0 - smoothstep(innerW, outerW, dist)) * smoothstep(0.008, 0.088, h);
      // Tiny secondary flutter on dangling translucent zooid fringes.
      float flutter = (1.0 - taper) * 0.0014 * sin(2.3 * time + rel.y * 28.0 + rel.x * 16.0);
      vec2 qTrail = p - (shift + vec2(flutter, 0.0)) / vec2(aspect, 1.0);
      q = mix(q, qTrail, mask);
    }
  }

  // Sample photo in linear light space for physically accurate optical blending.
  vec3 color = toLinear(texture(photo, q).rgb);

  // Air-water interface ripples, Fresnel reflection, Snell's window TIR, and meniscus glints.
  if (abs(h) < 0.115) {
    float weight = 1.0 - smoothstep(0.090, 0.115, abs(h));
    vec3 nearSea = swell(vec2(shifted.x, -0.115));
    color = mix(color, interfaceLight(q, nearSea, 0.52 * (nearSea.x - contact)), weight);
  }

  // Translucent pneumatophore specular response & upward water-caustic bounce light.
  if (h < -0.012 && h > -0.165 && abs(shifted.x) < 0.25) {
    float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
    float specSite = smoothstep(0.22, 0.82, lum);
    // Estimate smooth curved dome normal across the ribbed bladder.
    vec2 dome = vec2(local.x / 0.23, clamp((-local.y - 0.045) / 0.10, -1.0, 1.0));
    vec3 nFloat = normalize(vec3(dome.x * 0.62 + pose.z * 1.6 + pose.w * 2.5, -0.55, 0.85 - dome.y * 0.25));
    vec3 toGap = normalize(vec3((source.x - pivot.x) * aspect - dome.x * 0.2, -0.35, 0.88));
    float specShift = dot(nFloat, toGap) - 0.78;
    float upperFade = 1.0 - smoothstep(0.125, 0.165, -h);
    color += color * specSite * clamp(specShift * 0.55, -0.14, 0.24) * upperFade;

    // Subtle upward caustic bounce reflected from the sparkling water surface onto the lower float.
    float lowerRim = smoothstep(0.0, 0.025, -h) * (1.0 - smoothstep(0.032, 0.088, -h));
    float bounceCurv = swellCurvature(vec2(shifted.x, -0.04));
    float bounce = smoothstep(-0.15, 0.85, bounceCurv) * lowerRim * (0.25 + 0.75 * smoothstep(0.04, 0.45, color.b));
    color += vec3(0.025, 0.105, 0.165) * bounce * 0.38;
  }

  // Composite drifting storm clouds in rigid camera coordinates (no horizon seam),
  // using the displaced float silhouette `q` so there is no frozen cloud halo around the sail.
  float altitude = pivot.y - camWorld.y;
  if (altitude > skyLimits.x) {
    float clearSky = outsideFloat(q, crest) * outsideFloat(q, bladder);
    float background = smoothstep(skyLimits.x, skyLimits.x + 0.032, altitude) * clearSky;
    float edgeFade = smoothstep(0.0, 0.07, camWorld.x) * (1.0 - smoothstep(skyLimits.y - 0.06, skyLimits.y, camWorld.x));
    color = mix(color, sky(camWorld, background * edgeFade), background);
  }

  // Underwater volumetric god rays, wave-focused caustic sheets, and caustic shimmer on zooids.
  float waterLineY = lineHeight(p.x) / 941.0 + contact;
  float subDepth = p.y - waterLineY;
  if (subDepth > 0.004) {
    float caustic = 0.0;
    color += scattering(p, subDepth, caustic);

    // Project shimmering caustic ribbons directly onto the submerged zooids & fishing tentacle.
    float animalMask = smoothstep(0.05, 0.28, color.b - color.r * 0.35 + color.g * 0.25)
                     * (1.0 - smoothstep(0.14, 0.22, abs(rel.x + 0.065)))
                     * (1.0 - smoothstep(0.08, 0.56, subDepth));
    color += color * caustic * animalMask * 0.42;
  }

  pixel = vec4(toSrgb(color), 1.0);
}
