uniform sampler2D photo;
uniform sampler2D skyPlate;
uniform sampler2D sailMask;
uniform vec4 sailBox;      // (u0, v0, uWidth, vHeight) of sailMask in photo UV space
in vec2 uv;
flat in vec3 radiance;
flat in vec4 optics; // focus, isBubble, orientationPhase, bokehFactor
out vec4 pixel;

uniform float contactLine[9];
uniform vec2 tips;
uniform vec2 trail[25];

const float SKY_PLATE_HEIGHT = 368.0;

// Gravity-capillary dispersion consistent with swell.js (G_EFF = 1.25, SIGMA_EFF = 4.5e-5).
vec3 wave(vec2 p, vec2 k, float amplitude, float phase) {
  float kLen = length(k);
  float omega = sqrt((1.25 + 0.000045 * dot(k, k)) * kLen);
  float angle = dot(k, p) - omega * time + phase;
  return amplitude * vec3(sin(angle), k * cos(angle));
}

float contactHeight(float pxX) {
  float along = clamp((pxX - tips.x) / (tips.y - tips.x), 0.0, 1.0);
  int i = min(7, int(8.0 * along));
  return mix(contactLine[i], contactLine[i + 1], 8.0 * along - float(i));
}

float sampleSailMask(vec2 uvPos) {
  vec2 localUv = (uvPos - sailBox.xy) / sailBox.zw;
  if (localUv.x <= 0.0 || localUv.x >= 1.0 || localUv.y <= 0.0 || localUv.y >= 1.0) {
    return 0.0;
  }
  return texture(sailMask, localUv).r;
}

vec3 sampleSkyPlate(vec2 uvPos) {
  vec2 plateUv = vec2(clamp(uvPos.x, 0.0, 1.0), clamp(uvPos.y * (941.0 / SKY_PLATE_HEIGHT), 0.0, 1.0));
  return toLinear(texture(skyPlate, plateUv).rgb);
}

// Perspective-layered cloud drift in rigid camera coordinates from the clean inpainted sky plate.
// Driven by the shared atmospheric wind integral `atmosphere.x` and modulated by passing cloud wisps
// (`cloudTransmittance`) that simultaneously drive the underwater light shafts and surface glints.
vec3 sampleSky(vec2 p, vec2 dpDx, vec2 dpDy) {
  float hY = horizonHeight(p.x) / 941.0;
  float altitude = clamp((hY - p.y) / max(hY, 0.01), 0.0, 1.0);
  float horizonFade = smoothstep(0.0, 0.045, hY - p.y);
  float edgeFade = smoothstep(0.0, 0.07, p.x) * (1.0 - smoothstep(0.94, 1.0, p.x));
  // Higher overhead clouds travel slightly faster than distant horizon banks.
  float layerSpeed = mix(0.45, 1.15, altitude * altitude);
  float a = fract(atmosphere.x / 28.0);
  float b = fract(a + 0.5);
  vec2 wind = vec2((0.042 + 0.010 * sin(11.0 * p.y)) * layerSpeed, -0.0040 * layerSpeed)
            * horizonFade * edgeFade;

  vec2 uvA = p - (a - 0.5) * wind;
  vec2 uvB = p - (b - 0.5) * wind;
  // Keep sky samples strictly above the ocean horizon in skyPlate coordinates.
  float scaleY = 941.0 / SKY_PLATE_HEIGHT;
  float maxVA = (horizonHeight(uvA.x) - 1.5) / SKY_PLATE_HEIGHT;
  float maxVB = (horizonHeight(uvB.x) - 1.5) / SKY_PLATE_HEIGHT;
  vec2 skyDx = vec2(dpDx.x, dpDx.y * scaleY);
  vec2 skyDy = vec2(dpDy.x, dpDy.y * scaleY);
  vec3 sampleA = toLinear(textureGrad(skyPlate, vec2(clamp(uvA.x, 0.0, 1.0), clamp(uvA.y * scaleY, 0.0, maxVA)), skyDx, skyDy).rgb);
  vec3 sampleB = toLinear(textureGrad(skyPlate, vec2(clamp(uvB.x, 0.0, 1.0), clamp(uvB.y * scaleY, 0.0, maxVB)), skyDx, skyDy).rgb);
  float blend = smoothstep(0.0, 1.0, abs(2.0 * a - 1.0));
  vec3 skyCol = mix(sampleA, sampleB, blend);

  // Modulate cloud-break radiance and color temperature as translucent storm wisps cross the sky.
  float skyLum = dot(skyCol, vec3(0.2126, 0.7152, 0.0722));
  float breakWeight = smoothstep(0.04, 0.34, skyLum) * horizonFade;
  float trans = cloudTransmittance(p);
  skyCol *= mix(vec3(1.0), cloudColorShift(trans) * trans, 0.85 * breakWeight);
  return skyCol;
}

// Air-water interface optics in linear light: capillary waves, Fresnel reflection,
// Snell's window underside TIR, subtle meniscus chromatic dispersion, and glints.
vec3 interfaceLight(vec2 q, vec3 sea, float relativeHeight, float disoccluded) {
  vec2 size = vec2(1672.0, 941.0);
  vec2 px = q * size;
  float edge = lineHeight(q.x);
  float horizonPx = horizonHeight(q.x);
  float base = contactHeight(px.x);
  float span = smoothstep(tips.x - 5.0, tips.x + 9.0, px.x)
             * (1.0 - smoothstep(tips.y - 9.0, tips.y + 5.0, px.x));

  float distanceToLip = px.y - edge;
  // Perspective foreshortening across the receding surface ribbon toward the horizon.
  // +z points toward the horizon and -z toward the camera, matching swell.js and ocean.vert.
  float surfaceDist = distanceToLip < 0.0
    ? 0.0042 * (-distanceToLip) * (1.0 + 0.022 * (-distanceToLip))
    : -0.0038 * distanceToLip;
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

  // Keep surface optics strictly on the water below the true ocean-sky horizon.
  float onWater = smoothstep(horizonPx, horizonPx + 7.0, px.y);
  float pin = mix(1.0, smoothstep(0.0, max(5.0, edge - base), px.y - base), span);
  float nearEdge = (1.0 - smoothstep(6.0, 44.0, abs(distanceToLip))) * onWater;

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
  vec3 photoColor = vec3(
    texture(photo, (baseSample - disp) / size).r,
    texture(photo, baseSample / size).g,
    texture(photo, (baseSample + disp) / size).b
  );
  vec3 color = toLinear(photoColor);
  if (disoccluded > 0.0) {
    color = mix(color, sampleSkyPlate(baseSample / size), disoccluded);
  }

  // Live overhead sky luminance along the local reflection direction.
  vec2 skySamplePos = vec2(clamp(q.x - 0.06 * n.x, 0.02, 0.98), max(0.03, source.y + 0.05));
  float skyTrans = cloudTransmittance(skySamplePos);
  vec3 skyShift = cloudColorShift(skyTrans);
  vec3 skyLight = sampleSkyPlate(skySamplePos) * skyShift * skyTrans;

  // Compressed, wave-broken Fresnel reflection of the translucent sail & live storm sky.
  float mirror = mix(edge - 24.0, base, span);
  vec2 reflected = vec2(px.x - 80.0 * n.x, mirror - abs(px.y - mirror) * 1.55 - 7.0 - 72.0 * n.y);
  vec3 reflection = toLinear(texture(photo, reflected / size).rgb)
                  * mix(vec3(1.0), skyShift * skyTrans, 0.55 * (1.0 - span * 0.5));
  float sparkle = smoothstep(-0.04, 0.09, -n.y);
  color = mix(color, reflection, exposed * fresnel * (0.11 + 0.24 * sparkle));

  // Underside Total Internal Reflection (Snell's window silvery-cyan sheen along submerged wave lip).
  float tirZone = smoothstep(0.0, 3.0, depth) * (1.0 - smoothstep(4.0, 14.0, depth));
  float tirGlint = smoothstep(-0.03, 0.08, n.y) * tirZone;
  vec3 underGlow = vec3(0.09, 0.26, 0.42);
  color += underGlow * tirGlint * (0.16 + 0.20 * fresnel);

  // Wet meniscus climbing both tips of the pneumatophore, tinted by the live drifting sky.
  float endDistance = min(abs(px.x - tips.x), abs(px.x - tips.y));
  float rim = px.y - base + 3.0 * exp(-endDistance * 0.16);
  float highlight = span * shaft(rim, 1.55) * (0.045 + 0.20 * sparkle);
  color += (skyLight + vec3(0.04, 0.07, 0.10)) * highlight * (1.0 - color * 0.7);

  // Specular sun/cloud-gap glints on facets tilted toward the sky break,
  // using the actual cloud-break radiance modulated linearly (once) by live transmittance.
  float gapTrans = cloudTransmittance(source);
  vec3 gapLight = sampleSkyPlate(source) * cloudColorShift(gapTrans) * gapTrans;
  vec3 toLight = normalize(vec3((source.x - q.x) * aspect, 0.72, 0.34));
  vec3 halfVec = normalize(eye + toLight);
  float specAlign = clamp(dot(n, halfVec), 0.0, 1.0);
  float glint = pow(specAlign, 46.0);
  float bright = smoothstep(0.08, 0.65, color.b);
  color += gapLight * glint * (0.45 * exposed * bright + 0.18 * shaft(depth, 2.2));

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

  float horizonY = horizonHeight(camWorld.x) / 941.0;
  float waterlineY0 = lineHeight(camWorld.x) / 941.0;
  float camPxX = camWorld.x * 1672.0;
  float floatSpan = smoothstep(tips.x - 18.0, tips.x + 12.0, camPxX)
                  * (1.0 - smoothstep(tips.y - 12.0, tips.y + 18.0, camPxX));
  float contactY0 = contactHeight(camPxX) / 941.0;

  // Depth-dependent vertical bob parallax: 0 at distant sky & horizon, 1 at foreground water & float.
  float bobEndY = mix(waterlineY0, contactY0, floatSpan);
  float waterBob = smoothstep(horizonY, max(horizonY + 0.008, bobEndY), camWorld.y);
  vec2 p = camWorld + vec2(0.0, camera.x * waterBob);

  // Foreground Physalia float is at uniform focal depth (z = 1): full camera bob with zero vertical stretch.
  vec2 pFloat = camWorld + vec2(0.0, camera.x);
  vec2 relFloat = vec2((pFloat.x - pivot.x) * aspect, pFloat.y - pivot.y);
  vec2 shiftedFloat = relFloat - pose.xy;

  // Exact 2D inverse rotation for the floating colony.
  float cp = cos(pose.z);
  float sp = sin(pose.z);
  vec2 local = vec2(shiftedFloat.x * cp + shiftedFloat.y * sp, -shiftedFloat.x * sp + shiftedFloat.y * cp);

  // Subtle organic hydrostatic/wind flexing on the thin gas-filled pneumatophore crest.
  float sailHeight = clamp(-local.y / 0.14, 0.0, 1.0);
  float flexMask = sailHeight * sailHeight * (1.0 - smoothstep(0.14, 0.22, -local.y));
  local.x -= pose.w * flexMask * 0.42;
  local.y += pose.w * flexMask * 0.12 * clamp(local.x / 0.22, -1.0, 1.0);
  vec2 qRigid = pivot + local / vec2(aspect, 1.0);

  // Evaluate exact anti-aliased sail foreground mask down to the wet contact rim.
  float sailBasePx = contactHeight(qRigid.x * 1672.0);
  float aboveContact = 1.0 - smoothstep(sailBasePx + 1.0, sailBasePx + 9.0, qRigid.y * 941.0);
  float sailAlpha = sampleSailMask(qRigid) * aboveContact;

  // Precompute screen-space UV gradients outside branches for seamless mipmap selection.
  vec2 dCamDx = dFdx(camWorld);
  vec2 dCamDy = dFdy(camWorld);
  vec2 dRigidDx = dFdx(qRigid);
  vec2 dRigidDy = dFdy(qRigid);

  // Layer 1: Background (clean drifting sky above horizon; wavy ocean & submerged column below).
  vec2 rel = vec2((p.x - pivot.x) * aspect, p.y - pivot.y);
  vec2 shifted = rel - pose.xy;
  float offshore = smoothstep(scene.z * aspect, scene.z * aspect + 0.135, abs(shifted.x));
  vec3 sea = swell(vec2(shifted.x, 0.0));
  float rigid = pose.y + shifted.x * sp;
  float contact = mix(rigid, sea.x, offshore);
  float h = rel.y - contact;

  vec3 color;
  float skyWeight = 1.0 - smoothstep(horizonY - 0.0025, horizonY + 0.0025, camWorld.y);

  if (skyWeight >= 0.999) {
    // Pure sky region: never warped by float or wave displacement.
    color = sampleSky(camWorld, dCamDx, dCamDy);
  } else {
    // Water surface & submerged volume:
    // - Anchor wave heave to 0 at the distant horizon and fade rapidly below the dome meniscus
    //   so underwater sunbeams never bend vertically with the surface or Physalia's rocking.
    // - Restrict rigid body coupling underwater strictly to the immediate float contact rim,
    //   the small anterior zooid tuft, and the central zooid cluster (never the surrounding beams).
    float belowHorizon = smoothstep(horizonY, max(horizonY + 0.008, mix(horizonY, bobEndY, 0.78)), camWorld.y);
    float surface = (1.0 - smoothstep(0.010, 0.052, max(h, 0.0))) * belowHorizon;
    float floatRim = (1.0 - offshore) * waterBob * (1.0 - smoothstep(0.008, 0.028, h));
    float tuftBody = (1.0 - smoothstep(0.024, 0.044, abs(shifted.x + 0.212)))
                   * (1.0 - smoothstep(0.036, 0.056, h)) * waterBob;
    float clusterBody = (1.0 - smoothstep(0.072, 0.094, abs(shifted.x + 0.056)))
                      * (1.0 - smoothstep(0.065, 0.105, h)) * waterBob;
    float bodyWater = max(floatRim, max(tuftBody, clusterBody));

    vec2 qWater = vec2(p.x, p.y - contact * surface);
    vec2 q = mix(qWater, qRigid, bodyWater);

    // Small anterior zooid tuft under the left nose rides with the float + delicate local sway.
    if (h > 0.004 && h < 0.058 && shifted.x > -0.256 && shifted.x < -0.168) {
      float tuftMask = (1.0 - smoothstep(0.022, 0.042, abs(shifted.x + 0.212)))
                     * smoothstep(0.004, 0.016, h) * (1.0 - smoothstep(0.036, 0.056, h));
      float tuftSway = 0.0022 * sin(1.8 * time + h * 32.0 + sea.y * 8.0);
      q.x -= tuftMask * tuftSway / aspect;
    }

    // Depth-tapered deformation mask tightly hugging the zooid cluster & slender fishing tentacle
    // inside the dark shadow zone so the swaying colony never bends adjacent diagonal sunbeams.
    float sDepth = clamp((rel.y - trail[0].y) / 0.59, 0.0, 1.0);
    if (h > 0.012 && sDepth < 0.995) {
      float index = clamp(sDepth * 24.0, 0.0, 23.9999);
      int ti = int(index);
      vec2 shift = mix(trail[ti], trail[ti + 1], fract(index));

      // Smoothly shift mask center from cluster centroid (-0.056) to filament (-0.074),
      // keeping mask == 1.0 across all yellow zooid tips (sDepth <= 0.22) so none ever stretch,
      // then tapering cleanly below the gonodendra (sDepth 0.235..0.315) clear of the right beams.
      float taper = smoothstep(0.235, 0.315, sDepth);
      float centerX = mix(-0.056, -0.074, taper) + shift.x;
      float innerW = mix(0.072, 0.016, taper);
      float outerW = mix(0.094, 0.036, taper);
      float dist = abs(rel.x - centerX);

      if (dist < outerW) {
        float mask = (1.0 - smoothstep(innerW, outerW, dist)) * smoothstep(0.015, 0.070, h);
        // Tiny secondary flutter on dangling translucent zooid fringes.
        float flutter = (1.0 - taper) * 0.0014 * sin(2.3 * time + rel.y * 28.0 + rel.x * 16.0);
        vec2 qTrail = p - (shift + vec2(flutter, 0.0)) / vec2(aspect, 1.0);
        q = mix(q, qTrail, mask);
      }
    }

    // If background sampling behind the displaced sail hits the static sail footprint (or its
    // 2 px rim) above the water contact line, pull cleanly from the inpainted plate to avoid ghosting.
    float qBasePx = contactHeight(q.x * 1672.0);
    float rawMask = max(
      sampleSailMask(q),
      max(sampleSailMask(q + vec2(0.0, 2.5 / 941.0)), sampleSailMask(q + vec2(-2.5 / 1672.0, 0.0)))
    );
    float disoccluded = smoothstep(0.02, 0.28, rawMask)
                      * (1.0 - smoothstep(qBasePx - 1.0, qBasePx + 6.0, q.y * 941.0));

    color = toLinear(texture(photo, q).rgb);
    if (disoccluded > 0.0) {
      color = mix(color, sampleSkyPlate(q), disoccluded);
    }

    // Air-water interface ripples, Fresnel reflection, Snell's window TIR, and meniscus glints.
    if (abs(h) < 0.115) {
      float weight = 1.0 - smoothstep(0.090, 0.115, abs(h));
      vec3 nearSea = swell(vec2(shifted.x, -0.115));
      color = mix(color, interfaceLight(q, nearSea, 0.52 * (nearSea.x - contact), disoccluded), weight);
    }

    // Seamless blend right along the distant horizon line.
    if (skyWeight > 0.0) {
      color = mix(color, sampleSky(camWorld, dCamDx, dCamDy), skyWeight);
    }
  }

  // Layer 2: Composite rocking, flexing, specularly-lit Physalia sail cleanly over sky/background.
  if (sailAlpha > 0.001) {
    vec3 sailColor = toLinear(textureGrad(photo, qRigid, dRigidDx, dRigidDy).rgb);

    // Physically consistent wet-membrane optics on the translucent corrugated pneumatophore:
    // grazing Fresnel reflection + broad Blinn-Phong glossy sheen aligned with the overhead
    // cloud break `source`, gliding across the curved ribs as the colony pitches and flexes.
    float sailSkyTrans = cloudTransmittance(vec2(pivot.x + local.x * 0.35 / aspect, source.y));
    vec3 skyBreakColor = sampleSkyPlate(source) * cloudColorShift(sailSkyTrans) * sailSkyTrans;
    float hFloat = relFloat.y - (pose.y + shiftedFloat.x * sp);

    // Smooth curved dome normal in (X_right, Z_into_screen, UP), matching interfaceLight.
    float domeX = clamp(local.x / 0.23, -1.0, 1.0);
    float domeY = clamp((-local.y - 0.020) / 0.115, 0.0, 1.0);
    float rib = sin(local.x * 95.0 - domeY * 3.5) * smoothstep(0.22, 0.72, domeY);
    vec3 nFloat = normalize(vec3(
      domeX * 0.54 + rib * 0.15 + pose.z * 2.2 + pose.w * 4.5,
      -mix(0.86, 0.42, domeY),
      mix(0.26, 0.90, domeY)
    ));
    vec3 eyeFloat = normalize(vec3((0.5 - pFloat.x) * 0.35, -1.0, 0.08));
    vec3 toGap = normalize(vec3((source.x - pFloat.x) * aspect, 0.55, 0.72));
    vec3 halfFloat = normalize(eyeFloat + toGap);

    float cosView = clamp(dot(nFloat, eyeFloat), 0.0, 1.0);
    float memFresnel = 0.022 + 0.978 * pow(1.0 - cosView, 4.2);
    float ndh = clamp(dot(nFloat, halfFloat), 0.0, 1.0);
    // Broad glossy lobe for a diffuse storm-cloud opening + subtler highlight along wet ribs.
    float glossy = pow(ndh, 10.0) * 0.65 + pow(ndh, 26.0) * (0.35 + 0.35 * max(0.0, rib));
    float crestFade = smoothstep(0.012, 0.040, -hFloat) * (1.0 - smoothstep(0.130, 0.168, -hFloat));

    // Gently breathe existing translucent highlights with overhead cloud transmittance,
    // then add the physically sliding glossy wet-membrane sheen (energy-conserving, no clipping).
    float lum = dot(sailColor, vec3(0.2126, 0.7152, 0.0722));
    sailColor *= mix(vec3(1.0), cloudColorShift(sailSkyTrans) * sailSkyTrans, 0.18 * smoothstep(0.08, 0.55, lum));
    float sheen = glossy * (0.28 + 1.45 * memFresnel) * crestFade;
    sailColor += skyBreakColor * sheen * 0.24 * (1.0 - sailColor * 0.65);

    // Subtle upward cyan water-caustic bounce reflected from wave crests onto the lower float fold.
    float lowerRim = smoothstep(0.0, 0.024, -hFloat) * (1.0 - smoothstep(0.034, 0.090, -hFloat));
    float bounceCurv = swellCurvature(vec2(shiftedFloat.x, -0.04));
    float bounce = smoothstep(-0.15, 0.85, bounceCurv) * lowerRim * (0.25 + 0.75 * smoothstep(0.04, 0.45, sailColor.b));
    sailColor += vec3(0.025, 0.105, 0.165) * bounce * 0.38 * sailSkyTrans;

    color = mix(color, sailColor, sailAlpha);
  }

  // Underwater volumetric god rays, wave-focused caustic sheets, and caustic shimmer on zooids.
  // Use the ocean wave elevation `sea.x` rather than Physalia's rigid pitch/heave so light shafts
  // respond only to surface waves and overhead drifting storm clouds, with a smooth surface fade.
  float baseLineY = lineHeight(p.x) / 941.0;
  float subDepth = p.y - (baseLineY + sea.x);
  float clipDepth = p.y - (baseLineY + contact);
  if (subDepth > 0.004 && clipDepth > 0.002) {
    float underClip = smoothstep(0.002, 0.018, clipDepth);
    float caustic = 0.0;
    float skyIrrad = 1.0;
    vec3 shafts = scattering(p, subDepth, caustic, skyIrrad) * underClip;

    // Project shimmering caustic ribbons directly onto the submerged zooids & fishing tentacle.
    float animalMask = smoothstep(0.05, 0.28, color.b - color.r * 0.35 + color.g * 0.25)
                     * (1.0 - smoothstep(0.14, 0.22, abs(shifted.x + 0.065)))
                     * (1.0 - smoothstep(0.08, 0.56, subDepth));

    // Modulate the photographed underwater sunbeams in unison with passing overhead cloud shadows
    // traced along each refracted ray (leaves deep dark water and opaque zooids undisturbed).
    float beamMask = smoothstep(0.03, 0.22, color.g + color.b * 0.65 - color.r * 0.85)
                   * (1.0 - animalMask * 0.65)
                   * smoothstep(0.015, 0.085, subDepth)
                   * underClip;
    color *= mix(vec3(1.0), cloudColorShift(skyIrrad) * skyIrrad, 0.45 * beamMask);

    color += shafts;
    color += color * caustic * underClip * animalMask * 0.42;
  }

  pixel = vec4(toSrgb(color), 1.0);
}
