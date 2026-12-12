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
uniform vec2 trail[TRAIL_LEN];

const float SKY_PLATE_HEIGHT = 368.0;

// Gravity-capillary dispersion consistent with swell.js (G_SIM = 2.95, SIGMA_SIM = 0.000243).
vec3 wave(vec2 p, vec2 k, float amplitude, float phase) {
  float kLen = length(k);
  float omega = sqrt((G_SIM + SIGMA_SIM * dot(k, k)) * kLen);
  float angle = dot(k, p) - omega * time + phase;
  return amplitude * vec3(sin(angle), k * cos(angle));
}

float contactHeight(float pxX) {
  float along = clamp((pxX - tips.x) / (tips.y - tips.x), 0.0, 1.0);
  int i = min(7, int(8.0 * along));
  return mix(contactLine[i], contactLine[i + 1], 8.0 * along - float(i));
}

// Smooth 5-tap sub-texel filter on sailMask eliminates edge stair-stepping along the thin crest.
float sampleSailMask(vec2 uvPos) {
  vec2 localUv = (uvPos - sailBox.xy) / sailBox.zw;
  if (localUv.x <= 0.0 || localUv.x >= 1.0 || localUv.y <= 0.0 || localUv.y >= 1.0) {
    return 0.0;
  }
  vec2 texel = vec2(1.0 / 472.0, 1.0 / 148.0);
  float c  = texture(sailMask, localUv).r;
  float l  = texture(sailMask, localUv - vec2(texel.x, 0.0)).r;
  float r  = texture(sailMask, localUv + vec2(texel.x, 0.0)).r;
  float u  = texture(sailMask, localUv - vec2(0.0, texel.y)).r;
  float d  = texture(sailMask, localUv + vec2(0.0, texel.y)).r;
  float m = 0.44 * c + 0.14 * (l + r + u + d);
  return smoothstep(0.06, 0.94, m);
}

vec3 sampleSkyPlate(vec2 uvPos) {
  vec2 plateUv = vec2(clamp(uvPos.x, 0.0, 1.0), clamp(uvPos.y * (941.0 / SKY_PLATE_HEIGHT), 0.0, 1.0));
  return toLinear(texture(skyPlate, plateUv).rgb);
}

// Perspective-layered storm-cloud drift with tight flow-map crossfade (zero double-exposure ghosting)
// and organic 2D curl shear, coupled to the shared oceanic wind integral `atmosphere.x`.
vec3 sampleSky(vec2 p, vec2 dpDx, vec2 dpDy) {
  float hY = horizonHeight(p.x) / 941.0;
  float altitude = clamp((hY - p.y) / max(hY, 0.01), 0.0, 1.0);
  float horizonFade = smoothstep(0.0, 0.048, hY - p.y);
  float edgeFade = smoothstep(0.0, 0.06, p.x) * (1.0 - smoothstep(0.94, 1.0, p.x));

  // Higher overhead storm clouds drift faster than distant horizon cloud banks.
  float layerSpeed = mix(0.42, 1.12, altitude * altitude);
  float a = fract(atmosphere.x / 36.0);
  float b = fract(a + 0.5);

  // Subtle organic vertical billow shear from low-frequency fBM so clouds evolve rather than slide flatly.
  float billow = (fbm2(vec2(p.x * 3.8 - atmosphere.x * 0.004, p.y * 6.5)) - 0.5) * 0.0055;
  vec2 wind = vec2((0.020 + 0.004 * sin(9.5 * p.y)) * layerSpeed, (-0.0022 + billow) * layerSpeed)
            * horizonFade * edgeFade;

  vec2 uvA = p - (a - 0.5) * wind;
  vec2 uvB = p - (b - 0.5) * wind;

  float scaleY = 941.0 / SKY_PLATE_HEIGHT;
  float maxVA = (horizonHeight(uvA.x) - 1.5) / SKY_PLATE_HEIGHT;
  float maxVB = (horizonHeight(uvB.x) - 1.5) / SKY_PLATE_HEIGHT;
  vec2 skyDx = vec2(dpDx.x, dpDx.y * scaleY);
  vec2 skyDy = vec2(dpDy.x, dpDy.y * scaleY);
  vec3 sampleA = toLinear(textureGrad(skyPlate, vec2(clamp(uvA.x, 0.0, 1.0), clamp(uvA.y * scaleY, 0.0, maxVA)), skyDx, skyDy).rgb);
  vec3 sampleB = toLinear(textureGrad(skyPlate, vec2(clamp(uvB.x, 0.0, 1.0), clamp(uvB.y * scaleY, 0.0, maxVB)), skyDx, skyDy).rgb);
  float blend = smoothstep(0.0, 1.0, abs(2.0 * a - 1.0));
  vec3 skyCol = mix(sampleA, sampleB, blend);

  // Subtle atmospheric transmittance modulation across the bright storm opening.
  float skyLum = dot(skyCol, vec3(0.2126, 0.7152, 0.0722));
  float breakWeight = smoothstep(0.06, 0.38, skyLum) * horizonFade;
  float trans = cloudTransmittance(p);
  skyCol *= mix(vec3(1.0), cloudColorShift(trans) * trans, 0.58 * breakWeight);
  return skyCol;
}

// Evaluate concentric capillary-gravity rings radiating outward from the rocking Physalia hull.
vec3 hullRadiationRipples(vec2 px, float edge, float base) {
  float centerX = 0.5 * (tips.x + tips.y) + pose.x * 941.0;
  float centerY = base + pose.y * 941.0;
  // Perspective foreshortened radial distance around the elliptical floating hull footprint.
  vec2 d = vec2((px.x - centerX) / 210.0, (px.y - centerY) / 26.0);
  float r = length(d);
  float ringZone = smoothstep(0.68, 1.02, r) * (1.0 - smoothstep(1.35, 2.35, r));
  if (ringZone <= 0.001) return vec3(0.0);

  vec2 dir = d / max(r, 0.001);
  float kRing = 28.0;
  float omegaRing = sqrt((G_SIM + SIGMA_SIM * kRing * kRing) * kRing);
  float ph1 = kRing * r - omegaRing * time;
  float ph2 = (kRing * 1.65) * r - (omegaRing * 1.48) * time + 1.4;
  float env = ringZone * (0.35 + 0.65 * atmosphere.z);
  float amp = 0.00055 * env;
  float h = amp * (0.72 * sin(ph1) + 0.28 * sin(ph2));
  float dHdr = amp * (0.72 * kRing * cos(ph1) + 0.28 * (kRing * 1.65) * cos(ph2));
  return vec3(h, dHdr * dir.x * 0.08, dHdr * dir.y * 0.28);
}

// Air-water interface & 3D perspective open-ocean optics in linear light:
// receding perspective Gerstner swells, physical gravity-capillary ripples, hull radiation rings,
// Fresnel sky reflections, GGX microfacet glints, and dome-port Snell's window TIR underside.
vec3 interfaceLight(
  vec2 q,
  vec3 perspSea,
  vec3 nearSea,
  float distZ,
  float relativeHeight,
  float disoccluded
) {
  vec2 size = vec2(1672.0, 941.0);
  vec2 px = q * size;
  float edge = lineHeight(q.x);
  float horizonPx = horizonHeight(q.x);
  float base = contactHeight(px.x);
  float span = smoothstep(tips.x - 6.0, tips.x + 10.0, px.x)
             * (1.0 - smoothstep(tips.y - 10.0, tips.y + 6.0, px.x));

  float distanceToLip = px.y - edge;
  // Perspective surface coordinates (X_right, Z_toward_horizon) for capillary ripples.
  float surfaceZ = distanceToLip < 0.0 ? distZ : -0.0042 * distanceToLip;
  vec2 pos = vec2((q.x - scene.x) * aspect * (1.0 + 0.42 * max(0.0, surfaceZ)), surfaceZ);
  // Subtle orbital advection of short capillary wavelets by the underlying swell.
  pos.x += 0.0024 * sin(dot(pos, vec2(8.5, 11.0)) - 1.2 * time);

  // Distance-damped 6-octave physical gravity-capillary spectrum (zero horizon moiré).
  float capAA1 = exp(-0.18 * max(0.0, surfaceZ));
  float capAA2 = exp(-0.42 * max(0.0, surfaceZ));
  float capAA3 = exp(-0.85 * max(0.0, surfaceZ));
  vec3 ripple =
      wave(pos, vec2(18.0, 12.5),  0.00145 * capAA1, 0.9)
    + wave(pos, vec2(-31.0, 22.0), 0.00072 * capAA1, 2.1)
    + wave(pos, vec2(52.0, 34.0),  0.00034 * capAA2, 0.4)
    + wave(pos, vec2(-82.0, 66.0), 0.00017 * capAA2, 3.6)
    + wave(pos, vec2(124.0, 58.0), 0.000088 * capAA3, 1.5)
    + wave(pos, vec2(-172.0, 94.0), 0.000046 * capAA3, 4.9);

  // Add outward-radiating capillary rings from the rocking Physalia hull on the open surface.
  float onWater = smoothstep(horizonPx, horizonPx + 6.0, px.y);
  float aboveLip = smoothstep(2.0, -5.0, distanceToLip) * onWater;
  ripple += hullRadiationRipples(px, edge, base) * aboveLip;

  float pin = mix(1.0, smoothstep(0.0, max(5.0, edge - base), px.y - base), span);
  float nearEdge = (1.0 - smoothstep(10.0, 68.0, abs(distanceToLip))) * onWater;
  float openSurface = smoothstep(horizonPx + 1.0, horizonPx + 12.0, px.y) * smoothstep(4.0, -2.0, distanceToLip);

  // Constrain vertical dome-meniscus motion cleanly where the water ribbon under the float is narrow.
  float travel = min(6.0, max(1.4, 0.28 * (edge - base)));
  float offset = travel * tanh((relativeHeight + ripple.x) * 941.0 / travel) * nearEdge * pin;
  float depth = px.y - edge - offset;

  // Blend perspective mid-field wave normals above the lip with dome-port wave normals at the lip.
  vec3 activeSea = mix(nearSea, perspSea, openSurface);
  vec3 n = normalize(vec3(activeSea.yz + ripple.yz * 1.15, 1.0));
  vec3 eye = normalize(vec3((0.5 - q.x) * 0.36, -1.0, 0.14));
  float cosTheta = clamp(dot(eye, n), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 5.0);

  vec2 samplePx = px - vec2(0.0, offset);
  float exposed = smoothstep(0.0, 5.5, -depth) * onWater * pin;
  // Fade horizontal capillary UV warp cleanly near the distant horizon so far wave crests stay crisp.
  float nearHorizonDamp = smoothstep(horizonPx + 12.0, horizonPx + 36.0, px.y);
  samplePx.x += exposed * nearHorizonDamp * (ripple.y * 18.0 + activeSea.y * 10.0) * (0.35 + 0.65 * nearEdge);

  // Submerged side right beneath the dome meniscus: Snell's window refraction + physical Abbe dispersion.
  float below = smoothstep(0.0, 4.0, depth) * (1.0 - smoothstep(7.0, 28.0, depth));
  vec2 refractShift = vec2(-n.x * 16.0, -n.y * 9.0) * below;
  vec2 baseSample = samplePx + refractShift;
  vec2 disp = refractShift * 0.036;
  vec3 photoColor = vec3(
    texture(photo, (baseSample - disp) / size).r,
    texture(photo, baseSample / size).g,
    texture(photo, (baseSample + disp) / size).b
  );
  vec3 color = toLinear(photoColor);
  if (disoccluded > 0.0) {
    color = mix(color, sampleSkyPlate(baseSample / size), disoccluded);
  }

  // Live drifting overhead sky luminance along the local reflection direction.
  vec2 skySamplePos = vec2(clamp(q.x - 0.07 * n.x, 0.02, 0.98), max(0.03, source.y + 0.04));
  float skyTrans = cloudTransmittance(skySamplePos);
  vec3 skyShift = cloudColorShift(skyTrans);
  vec3 skyLight = sampleSkyPlate(skySamplePos) * skyShift * skyTrans;

  // Wave-broken Fresnel reflection of the translucent Physalia flank & live storm sky.
  float mirror = mix(edge - 24.0, base, span);
  vec2 reflected = vec2(px.x - 72.0 * n.x, mirror - abs(px.y - mirror) * 1.50 - 6.0 - 66.0 * n.y);
  vec3 reflection = toLinear(texture(photo, reflected / size).rgb)
                  * mix(vec3(1.0), skyShift * skyTrans, 0.52 * (1.0 - span * 0.5));
  float slopeFace = smoothstep(-0.04, 0.09, -n.y);
  color = mix(color, reflection, exposed * fresnel * (0.09 + 0.22 * slopeFace));

  // Subtle wave-slope shading across receding open-ocean swells (crests catch cool skylight,
  // troughs deepen into rich ocean indigo — makes 3D rolling waves visibly travel across the sea!).
  float swellSlopeShade = clamp(-activeSea.z * 2.2 - activeSea.y * 0.85, -0.18, 0.24);
  color *= 1.0 + openSurface * (1.0 - span * 0.65) * swellSlopeShade;

  // Underside Total Internal Reflection (Snell's window silvery-cyan liquid mirror under wave lip).
  float tirZone = smoothstep(0.0, 2.8, depth) * (1.0 - smoothstep(4.5, 16.0, depth));
  float tirGlint = smoothstep(-0.02, 0.09, n.y) * tirZone;
  vec3 underGlow = vec3(0.08, 0.25, 0.42);
  color += underGlow * tirGlint * (0.14 + 0.22 * fresnel);

  // Crisp glossy wet meniscus climbing both tips of the pneumatophore & front contact rim.
  float endDistance = min(abs(px.x - tips.x), abs(px.x - tips.y));
  float rim = px.y - base + 2.8 * exp(-endDistance * 0.16);
  float highlight = span * shaft(rim, 1.45) * (0.035 + 0.18 * slopeFace);
  color += (skyLight + vec3(0.03, 0.06, 0.09)) * highlight * (1.0 - color * 0.72);

  // Crisp physically based GGX microfacet specular glints on facets tilted toward the cloud break.
  float gapTrans = cloudTransmittance(source);
  vec3 gapLight = sampleSkyPlate(source) * cloudColorShift(gapTrans) * gapTrans;
  vec3 toLight = normalize(vec3((source.x - q.x) * aspect, 0.72, 0.34));
  vec3 halfVec = normalize(eye + toLight);
  float ndh = clamp(dot(n, halfVec), 0.0, 1.0);
  float glint = min(2.2, ggxD(ndh, 0.12) * 0.085);
  float bright = smoothstep(0.06, 0.58, color.b + color.g * 0.3);
  color += gapLight * glint * (0.34 * exposed * bright + 0.16 * shaft(depth, 1.9)) * (1.0 - color * 0.55);

  // Crisp, thin dark refractive crease right along the acrylic dome-port meniscus contact.
  color *= 1.0 - 0.16 * shaft(depth - 2.3, 2.3);
  return color;
}

// Photographic point-spread function: irregular tumbling marine snow flocculates &
// specular crescent micro-bubbles in focus, transitioning to whisper-soft lens bokeh out of focus.
vec3 particleLight() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float focus = optics.x;
  float bokeh = optics.w;

  // Ultra-soft wide-angle lens aperture bokeh with smooth feathered falloff (no hard circle rim).
  float disc = (1.0 - smoothstep(0.32, 0.96, r)) * (0.76 + 0.16 * exp(-12.0 * (r - 0.54) * (r - 0.54)));
  float sharp = exp(-5.6 * r * r);
  float profile = mix(sharp, disc, bokeh * 0.72);

  if (optics.y > 0.5) {
    // In-focus surface micro-bubble: dark refractive interior, silver-cyan rim, top crescent glint.
    float rim = shaft(r - 0.48, 0.16);
    float glint = exp(-34.0 * dot(p - vec2(0.12, -0.36), p - vec2(0.12, -0.36)));
    profile = mix(profile, 0.36 * rim + 1.15 * glint, focus);
  } else {
    // Organic marine snow flocculate: gently elongated & subtly multi-lobed silhouette when in focus.
    vec2 axis = vec2(cos(optics.z), sin(optics.z));
    float stretch = dot(p, axis);
    float theta = atan(p.y, p.x) - optics.z;
    float irregularity = 1.0 + 0.22 * cos(3.0 * theta) + 0.12 * sin(5.0 * theta + optics.z);
    profile *= mix(1.0, exp(-3.4 * stretch * stretch) * clamp(irregularity, 0.65, 1.25), focus);
  }

  return radiance * profile * (1.0 - smoothstep(0.76, 1.0, r));
}

// Smooth Catmull-Rom lookup along the 33-node inextensible siphonophore chain + local tangent slope.
vec2 sampleTrail(float sDepth, out float slopeX) {
  float fIdx = clamp(sDepth * float(TRAIL_LEN - 1), 0.0, float(TRAIL_LEN - 1) - 0.0001);
  int i = int(fIdx);
  float f = fract(fIdx);
  int i0 = max(0, i - 1);
  int i1 = i;
  int i2 = min(TRAIL_LEN - 1, i + 1);
  int i3 = min(TRAIL_LEN - 1, i + 2);

  vec2 p0 = trail[i0];
  vec2 p1 = trail[i1];
  vec2 p2 = trail[i2];
  vec2 p3 = trail[i3];

  vec2 pos = vec2(
    catmullRom(p0.x, p1.x, p2.x, p3.x, f),
    catmullRom(p0.y, p1.y, p2.y, p3.y, f)
  );
  // Local horizontal tangent dx/dy for smooth rotation-matched cluster/filament warping.
  float dx = (p2.x - p0.x) * 0.5;
  slopeX = clamp(dx / (0.59 / float(TRAIL_LEN - 1)), -0.35, 0.35);
  return pos;
}

void main() {
  if (particles) {
    pixel = vec4(particleLight(), 0.0);
    return;
  }

  vec2 pivot = scene.xy;
  vec2 frame = (uv - 0.5) * crop + 0.5;

  // Rigid camera roll, pitch & buoyant lateral sway apply uniformly to sky, horizon, and ocean.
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

  // Organic hydrostatic/aerodynamic flexing on the thin pressurized pneumatophore crest
  // plus subtle slow travelling bladder-wall pressure wave along the translucent sail.
  float sailHeight = clamp(-local.y / 0.14, 0.0, 1.0);
  float flexMask = sailHeight * sailHeight * (1.0 - smoothstep(0.14, 0.22, -local.y));
  float bladderBreath = 0.0008 * sin(0.75 * time - local.x * 9.0) * sailHeight;
  local.x -= (pose.w * 0.44 + bladderBreath) * flexMask;
  local.y += (pose.w * 0.13 * clamp(local.x / 0.22, -1.0, 1.0) - 0.55 * bladderBreath) * flexMask;
  vec2 qRigid = pivot + local / vec2(aspect, 1.0);

  // Evaluate sub-pixel filtered sail foreground mask down to the wet contact rim.
  float sailBasePx = contactHeight(qRigid.x * 1672.0);
  float aboveContact = 1.0 - smoothstep(sailBasePx + 0.5, sailBasePx + 8.0, qRigid.y * 941.0);
  float sailAlpha = sampleSailMask(qRigid) * aboveContact;

  // Precompute screen-space UV gradients outside branches for seamless mipmap selection.
  vec2 dCamDx = dFdx(camWorld);
  vec2 dCamDy = dFdy(camWorld);
  vec2 dRigidDx = dFdx(qRigid);
  vec2 dRigidDy = dFdy(qRigid);

  // Layer 1: Background (clean drifting sky above horizon; 3D perspective ocean & submerged column below).
  vec2 rel = vec2((p.x - pivot.x) * aspect, p.y - pivot.y);
  vec2 shifted = rel - pose.xy;
  float offshore = smoothstep(scene.z * aspect, scene.z * aspect + 0.135, abs(shifted.x));

  // True 3D perspective ocean distance z(y) between horizon and foreground dome waterline:
  // swells visibly roll across receding open water instead of heaving synchronously as a 1D sheet.
  float dFromHorizon = max(0.0025, camWorld.y - horizonY);
  float perspDistZ = camWorld.y < waterlineY0
    ? clamp(0.048 / dFromHorizon - 0.65, 0.0, 10.5)
    : 0.0;
  vec2 perspWorld = vec2(shifted.x * (1.0 + 0.42 * perspDistZ), perspDistZ);
  vec2 horizDisp = vec2(0.0);
  vec3 perspSea = swellPerspective(perspWorld, perspDistZ, horizDisp);
  vec3 sea = swell(vec2(shifted.x, 0.0));

  // Near the dome/float use colony-plane swell; on receding open surface blend seamlessly to 3D perspective swell.
  float openOceanW = smoothstep(waterlineY0 + 0.005, max(horizonY + 0.006, waterlineY0 - 0.025), camWorld.y) * offshore;
  vec3 surfSea = mix(sea, perspSea, openOceanW);
  float rigid = pose.y + shifted.x * sp;
  float contact = mix(rigid, surfSea.x, offshore);
  float h = rel.y - contact;

  vec3 color;
  float skyWeight = 1.0 - smoothstep(horizonY - 0.0022, horizonY + 0.0022, camWorld.y);

  if (skyWeight >= 0.999) {
    color = sampleSky(camWorld, dCamDx, dCamDy);
  } else {
    float belowHorizon = smoothstep(horizonY, max(horizonY + 0.007, mix(horizonY, bobEndY, 0.74)), camWorld.y);
    float surface = (1.0 - smoothstep(0.010, 0.052, max(h, 0.0))) * belowHorizon;

    // Restrict rigid body coupling strictly to the water contact rim (not open waves behind the sail),
    // the anterior zooid tuft (centered at measured relX = -0.222), and the central zooid cluster.
    float floatRim = (1.0 - offshore) * waterBob
                   * smoothstep(-0.024, -0.004, h) * (1.0 - smoothstep(0.008, 0.028, h));
    float tuftBody = (1.0 - smoothstep(0.026, 0.046, abs(shifted.x + 0.222)))
                   * (1.0 - smoothstep(0.036, 0.056, h)) * waterBob;
    float clusterBody = (1.0 - smoothstep(0.072, 0.094, abs(shifted.x + 0.056)))
                      * (1.0 - smoothstep(0.065, 0.105, h)) * waterBob;
    float bodyWater = max(floatRim, max(tuftBody, clusterBody));

    // Apply both vertical wave heave AND gentle trochoidal horizontal advection on the open surface.
    float horizWeight = openOceanW * belowHorizon / (1.0 + 0.35 * perspDistZ);
    vec2 qWater = vec2(p.x - horizDisp.x * horizWeight / aspect, p.y - contact * surface);
    vec2 q = mix(qWater, qRigid, bodyWater);

    // Anterior blue zooid tuft under the left nose: coupled spring-pendulum sway (`atmosphere.w`)
    // + delicate polyp micro-flutter, strictly centered on measured relX = -0.222.
    if (h > 0.003 && h < 0.060 && shifted.x > -0.270 && shifted.x < -0.174) {
      float tuftMask = (1.0 - smoothstep(0.024, 0.044, abs(shifted.x + 0.222)))
                     * smoothstep(0.003, 0.015, h) * (1.0 - smoothstep(0.038, 0.058, h));
      float depthFrac = clamp(h / 0.045, 0.0, 1.0);
      float tuftFlutter = 0.0009 * sin(1.15 * time + h * 34.0 + sea.y * 8.0);
      q.x -= tuftMask * (atmosphere.w * depthFrac + tuftFlutter) / aspect;
    }

    // Smooth 32-link gelatinous siphonophore filament & zooid cluster deformation:
    // tightly hugs the cluster and slender spiral tentacle inside the shadow corridor so adjacent
    // diagonal sunbeams NEVER bend, while allowing graceful, phase-lagged S-curves & polyp breathing.
    float sDepth = clamp((rel.y - trail[0].y) / 0.59, 0.0, 1.0);
    if (h > 0.010 && sDepth < 0.996) {
      float slopeX = 0.0;
      vec2 shift = sampleTrail(sDepth, slopeX);

      // Keep mask == 1.0 across all yellow gonodendra tips (sDepth <= 0.225), then taper
      // smoothly below the zooid cluster (sDepth 0.235..0.320) to tightly hug the beaded tentacle.
      float taper = smoothstep(0.235, 0.320, sDepth);
      float centerX = mix(-0.056, -0.074, taper) + shift.x;
      float innerW = mix(0.074, 0.018, taper);
      float outerW = mix(0.095, 0.038, taper);
      float dist = abs(rel.x - centerX);

      if (dist < outerW) {
        float mask = (1.0 - smoothstep(innerW, outerW, dist)) * smoothstep(0.014, 0.068, h);

        // Local tangent-aligned micro-rotation prevents shear where the filament curves.
        float localDx = rel.x - centerX;
        float tanDy = -localDx * slopeX * 0.35 * (1.0 - taper * 0.5);

        // Divergence-free organic micro-breathing on outer hanging translucent zooid polyps.
        float fringeW = (1.0 - taper) * smoothstep(0.020, 0.065, dist) * smoothstep(0.025, 0.080, h);
        float nX = fbm2(vec2(rel.x * 16.0 + 0.18 * time, rel.y * 14.0 - 0.13 * time)) - 0.5;
        float nY = fbm2(vec2(rel.x * 16.0 - 0.15 * time + 7.3, rel.y * 14.0 + 0.16 * time)) - 0.5;
        vec2 polypBreath = fringeW * vec2(0.0034 * nX, 0.0018 * nY);

        vec2 qTrail = p - (shift + vec2(polypBreath.x, tanDy + polypBreath.y)) / vec2(aspect, 1.0);
        q = mix(q, qTrail, mask);
      }
    }

    // Clean disocclusion strictly within the static sail footprint (plus 2px rim) so background
    // sampling behind the rocking sail pulls seamlessly from skyPlate without bleeding onto open waves.
    float qBasePx = contactHeight(q.x * 1672.0);
    float rawMask = max(
      sampleSailMask(q),
      max(sampleSailMask(q + vec2(0.0, 2.0 / 941.0)), sampleSailMask(q + vec2(-2.0 / 1672.0, 2.0 / 941.0)))
    );
    float disoccluded = smoothstep(0.04, 0.35, rawMask)
                      * (1.0 - smoothstep(qBasePx - 1.5, qBasePx + 5.5, q.y * 941.0));

    // Subtle near-surface underwater optical wave-refraction shimmer (strictly top 8% under lip).
    float subLip = p.y - (waterlineY0 + sea.x);
    if (subLip > 0.005 && subLip < 0.095) {
      float shimmerW = smoothstep(0.005, 0.020, subLip) * (1.0 - smoothstep(0.035, 0.095, subLip));
      vec2 refractMicro = vec2(
        sin(p.x * 54.0 - 2.1 * time + p.y * 22.0),
        cos(p.x * 40.0 + 1.8 * time - p.y * 28.0)
      ) * 0.00036 * shimmerW * (1.0 - bodyWater);
      q += refractMicro;
    }

    color = toLinear(texture(photo, q).rgb);
    if (disoccluded > 0.0) {
      color = mix(color, sampleSkyPlate(q), disoccluded);
    }

    // Air-water interface & open-ocean perspective surface optics (ripples, Fresnel, GGX glints, TIR).
    if (abs(h) < 0.125 || openOceanW > 0.01) {
      float weight = max(openOceanW, 1.0 - smoothstep(0.095, 0.125, abs(h)));
      vec3 nearSea = swell(vec2(shifted.x, -0.26));
      color = mix(
        color,
        interfaceLight(q, perspSea, nearSea, perspDistZ, 0.56 * (nearSea.x - contact), disoccluded),
        weight
      );
    }

    // Seamless blend right along the distant horizon line.
    if (skyWeight > 0.0) {
      color = mix(color, sampleSky(camWorld, dCamDx, dCamDy), skyWeight);
    }
  }

  // Layer 2: Crystal-clear, rocking, flexing translucent Physalia pneumatophore sail.
  if (sailAlpha > 0.001) {
    vec3 sailColor = toLinear(textureGrad(photo, qRigid, dRigidDx, dRigidDy).rgb);

    // Live drifting storm-cloud transmittance behind the translucent chitinous gas bladder.
    float sailSkyTrans = cloudTransmittance(vec2(pivot.x + local.x * 0.35 / aspect, source.y));
    vec3 skyShift = cloudColorShift(sailSkyTrans);
    vec3 skyBreakColor = sampleSkyPlate(source) * skyShift * sailSkyTrans;
    float hFloat = relFloat.y - (pose.y + shiftedFloat.x * sp);

    // Curved corrugated pneumatophore dome normal in (X_right, Z_into_screen, UP).
    float domeX = clamp(local.x / 0.23, -1.0, 1.0);
    float domeY = clamp((-local.y - 0.020) / 0.115, 0.0, 1.0);
    float rib = sin(local.x * 96.0 - domeY * 3.4) * smoothstep(0.24, 0.74, domeY);
    vec3 nFloat = normalize(vec3(
      domeX * 0.52 + rib * 0.18 + pose.z * 2.4 + pose.w * 4.8,
      -mix(0.86, 0.44, domeY),
      mix(0.26, 0.90, domeY)
    ));
    vec3 eyeFloat = normalize(vec3((0.5 - pFloat.x) * 0.35, -1.0, 0.08));
    vec3 toGap = normalize(vec3((source.x - pFloat.x) * aspect, 0.55, 0.72));
    vec3 halfFloat = normalize(eyeFloat + toGap);

    float cosView = clamp(dot(nFloat, eyeFloat), 0.0, 1.0);
    float memFresnel = 0.025 + 0.975 * pow(1.0 - cosView, 4.8);
    float ndh = clamp(dot(nFloat, halfFloat), 0.0, 1.0);

    // Crisp wet-chitin GGX specular glints localized strictly to wet corrugated ribs & crest highlights
    // (preserves the icy crystal-blue translucency without milky warm wash over the entire bladder).
    float lum = dot(sailColor, vec3(0.2126, 0.7152, 0.0722));
    float wetRibSite = smoothstep(0.14, 0.68, lum) * (0.40 + 0.60 * max(0.0, rib));
    float crispGlint = min(1.8, ggxD(ndh, 0.15) * 0.055) * wetRibSite;
    float crestFade = smoothstep(0.014, 0.042, -hFloat) * (1.0 - smoothstep(0.132, 0.168, -hFloat));

    // Gentle translucent skylight breathing through the thin clear membrane wall.
    sailColor *= mix(vec3(1.0), skyShift * sailSkyTrans, 0.22 * smoothstep(0.06, 0.50, lum));

    // Cool silver-cyan wet chitin specular glint + subtle thin-film iridescence on grazing ridges.
    vec3 coolWetTint = mix(vec3(0.76, 0.88, 1.04), skyBreakColor, 0.38);
    float sheen = crispGlint * (0.35 + 1.35 * memFresnel) * crestFade;
    sailColor += coolWetTint * sheen * 0.22 * (1.0 - sailColor * 0.72);

    // Live upward cyan water-caustic bounce reflected from passing wave crests onto the lower float fold.
    float lowerRim = smoothstep(0.0, 0.022, -hFloat) * (1.0 - smoothstep(0.032, 0.086, -hFloat));
    float bounceCurv = swellCurvature(vec2(shiftedFloat.x, -0.04));
    float bounce = smoothstep(-0.10, 0.90, bounceCurv) * lowerRim
                 * (0.25 + 0.75 * smoothstep(0.04, 0.45, sailColor.b));
    sailColor += vec3(0.020, 0.105, 0.170) * bounce * 0.34 * sailSkyTrans;

    // Seamless foreground meniscus kiss: where the rolling wave lip rises right across the front
    // of the float's base, blend softly so the float sits physically IN the water rather than on top.
    float frontLip = smoothstep(0.008, -0.002, p.y - (waterlineY0 + sea.x));
    float lipSoft = mix(1.0, 0.82, (1.0 - frontLip) * smoothstep(0.015, 0.0, -hFloat));
    color = mix(color, sailColor, sailAlpha * lipSoft);
  }

  // Layer 3: Underwater volumetric god rays, optical wave-focused caustic sheets & zooid caustics.
  float baseLineY = lineHeight(p.x) / 941.0;
  float subDepth = p.y - (baseLineY + sea.x);
  float clipDepth = p.y - (baseLineY + contact);
  if (subDepth > 0.004 && clipDepth > 0.002) {
    float underClip = smoothstep(0.002, 0.018, clipDepth);
    float caustic = 0.0;
    float causticMod = 1.0;
    float skyIrrad = 1.0;
    vec3 shafts = scattering(p, subDepth, caustic, causticMod, skyIrrad) * underClip;

    // Mask covering the submerged translucent blue zooids & beaded fishing tentacle.
    float animalMask = smoothstep(0.05, 0.26, color.b - color.r * 0.35 + color.g * 0.25)
                     * (1.0 - smoothstep(0.14, 0.22, abs(shifted.x + 0.065)))
                     * (1.0 - smoothstep(0.08, 0.62, subDepth));

    // Energy-conserving multiplicative modulation of the real photographed sunbeams by both
    // passing overhead storm clouds AND wave-focused caustic curtains (leaves dark abyss untouched).
    float beamMask = smoothstep(0.025, 0.19, color.g + color.b * 0.65 - color.r * 0.85)
                   * (1.0 - animalMask * 0.68)
                   * smoothstep(0.014, 0.080, subDepth)
                   * underClip;
    color *= mix(vec3(1.0), cloudColorShift(skyIrrad) * causticMod, 0.52 * beamMask);

    color += shafts;
    // Live undulating caustic ribbons dancing over the translucent blue zooids & spiral tentacle.
    color += color * caustic * underClip * animalMask * 0.48;
  }

  // Ultra-subtle temporal photographic micro-dither eliminates 8-bit dark-ocean color banding
  // while imparting natural low-light marine cinema sensor liveliness.
  float dither = (hash21(gl_FragCoord.xy + fract(time * 24.0) * 137.0) - 0.5) * (1.2 / 255.0);
  pixel = vec4(toSrgb(color) + dither, 1.0);
}
