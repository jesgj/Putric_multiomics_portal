// Lengths are in image heights (H ≈ 0.30 m for a ~14 cm Physalia float),
// time in seconds, screen +y downward, +z receding toward the horizon.
// Physical deep-water gravity-capillary dispersion scaled by a serene 0.30×
// slow-motion underwater cinematography factor (≈80 fps played at 24 fps):
//   g_sim     = (9.81 / 0.30) * 0.30^2  ≈ 2.95 H/s^2
//   sigma_sim = (7.28e-5 / 0.30^3) * 0.30^2 ≈ 0.000243 H^3/s^2
// One shared 8-mode directional Gerstner/trochoidal wave spectrum drives buoyancy,
// perspective surface waves, dome-port meniscus, orbital flow, caustics, and optics.
export const NUM_WAVES = 8;
export const TRAIL_LINKS = 32;

const G_SIM = 2.95;
const SIGMA_SIM = 0.000243;

// [kx, kz, amplitude (H), phase (rad), steepness Q]
// Calm, harmonious open-ocean swell (dominant periods 5.5–7.5 s) with gentle
// rolling harmonics and steeply decaying chop so motion feels weightless and serene.
const modes = [
  [0.18, 0.16, 0.0040, 0.3, 0.45],   // Primary deep ocean swell (T ≈ 7.4 s)
  [-0.28, 0.26, 0.0024, 2.1, 0.42],  // Harmonious oblique cross-swell (T ≈ 5.9 s)
  [0.54, 0.40, 0.0016, 4.2, 0.42],   // Gentle rolling mid-swell (T ≈ 4.5 s)
  [-0.92, 0.68, 0.00095, 1.1, 0.38], // Soft opposing wave train (T ≈ 3.4 s)
  [1.65, 1.15, 0.00052, 3.5, 0.34],  // Mild wind-wave ripple (T ≈ 2.6 s)
  [-2.65, 1.85, 0.00028, 5.2, 0.30], // Soft cross-chop (T ≈ 2.0 s)
  [4.10, 3.00, 0.00014, 0.8, 0.25],  // Fine rolling wavelets (T ≈ 1.6 s)
  [-6.10, 4.30, 0.000075, 2.9, 0.22], // Subtle surface lenses (T ≈ 1.3 s)
].map(([x, z, amplitude, phase, steepness]) => {
  const k = Math.hypot(x, z);
  const omega = Math.sqrt((G_SIM + SIGMA_SIM * k * k) * k);
  return { x, z, amplitude, phase, steepness, k, omega };
});

const dt = 1 / 120;
const links = TRAIL_LINKS;
const length = 0.59;
const spacing = length / links;
const rootX = (1150 - 1219) / 941;
const tuftRootX = (1010 - 1219) / 941; // Exact anterior zooid tuft centroid (-0.222)
const radius = (1441 - 998) / (2 * 941);

// Least-squares waterplane integration over [-radius, radius] so wavelengths
// shorter than the float average out naturally in heave, pitch, and surge.
const hull = modes.map(({ x }) => {
  const a = x * radius;
  if (Math.abs(a) < 1e-6) return { mean: 1, slope: 0, curv: 0 };
  const mean = Math.sin(a) / a;
  const slope = (3 * (mean - Math.cos(a))) / (radius * a);
  return { mean, slope, curv: -x * x * mean };
});

// Tapered siphonophore filament parameters:
// links 1..7 are the denser, slightly stiffer gelatinous zooid/gonodendron cluster;
// links 8..32 transition into the ultra-supple, nearly neutrally-buoyant beaded tentacle.
const linkProfile = Array.from({ length: links + 1 }, (_, i) => {
  const s = i / links;
  const cluster = Math.max(0, 1 - s / 0.25);
  return {
    linearDrag: 2.0 + 4.4 * (1 - cluster * 0.65),
    quadDrag: 16 + 52 * (1 - cluster * 0.72),
    stiffness: 0.36 * cluster * cluster + 0.004,
    weightScale: 0.55 + 0.85 * cluster,
    // Soft restoring fluid containment keeps the graceful S-curve clear of right sunbeams.
    contain: 0.35 + 0.55 * s,
  };
});

export function createSwell() {
  const waves = new Float32Array(modes.length * 4);
  const pose = new Float32Array(4);       // surge, heave, pitch, elastic bladder flex
  const camera = new Float32Array(4);     // bob parallax, rigid roll, rigid pitch, lateral sway
  const atmosphere = new Float32Array(4); // integrated cloud travel, wind gust, hull radiation energy, tuft sway
  const trail = new Float32Array((links + 1) * 2);

  const velX = new Float64Array(links + 1);
  const velY = new Float64Array(links + 1);
  const flowX = new Float64Array(links + 1);
  const flowY = new Float64Array(links + 1);

  let surge = 0, surgeRate = 0;
  let heave = 0, heaveRate = 0;
  let pitch = 0, pitchRate = 0;
  let flex = 0, flexRate = 0;
  let camBob = 0, camBobRate = 0;
  let camRoll = 0, camRollRate = 0;
  let camPitch = 0, camPitchRate = 0;
  let camSway = 0, camSwayRate = 0;
  let hullEnergy = 0;
  let tuftSway = 0, tuftSwayRate = 0;
  let cloudTravel = -24;
  let time = -24;

  function step() {
    time += dt;
    let lift = 0, liftRate = 0;
    let slope = 0, slopeRate = 0;
    let waterU = 0, waterAcc = 0;
    let curvature = 0;
    let nearLift = 0, nearSlope = 0, nearFront = 0, nearU = 0;
    let tuftFlow = 0;
    let stokesSurface = 0;

    flowX.fill(0);
    flowY.fill(0);

    for (let j = 0; j < modes.length; j++) {
      const { x, z, amplitude, phase, steepness, k, omega } = modes[j];
      const angle0 = phase - omega * time;
      waves[4 * j] = x;
      waves[4 * j + 1] = z;
      waves[4 * j + 2] = amplitude;
      waves[4 * j + 3] = angle0;

      // Evaluate wave phase at the colony's live surged horizontal coordinate.
      const angle = angle0 + x * surge;
      const s = Math.sin(angle);
      const c = Math.cos(angle);
      const { mean, slope: hSlope, curv } = hull[j];

      // Trochoidal elevation (+y downward, crest at sin = -1) & orbital velocity.
      lift += amplitude * s * mean;
      liftRate += -amplitude * omega * c * mean;
      slope += amplitude * c * hSlope;
      slopeRate += amplitude * omega * s * hSlope;
      waterU += -amplitude * omega * (x / k) * s * mean;
      waterAcc += amplitude * omega * omega * (x / k) * c * mean;
      curvature += amplitude * s * curv * (1 + 0.35 * steepness);
      stokesSurface += amplitude * amplitude * omega * k * (x / k);

      // Wave state at the photographer's dome port in front of the colony (z ≈ -0.26).
      const near = angle0 - 0.26 * z - 0.22 * x;
      nearLift += amplitude * Math.sin(near);
      nearSlope += amplitude * x * Math.cos(near);
      nearFront += amplitude * z * Math.cos(near);
      nearU += -amplitude * omega * (x / k) * Math.sin(near);

      // Local orbital flow at the anterior zooid tuft under the left nose.
      const tuftAngle = angle0 + x * (tuftRootX + surge);
      tuftFlow += -amplitude * omega * (x / k) * Math.sin(tuftAngle) * Math.exp(-k * 0.032);

      // Deep-water 2D orbital flow (horizontal + vertical) & Stokes drift along the filament.
      for (let i = 1; i <= links; i++) {
        const depth = Math.max(0.005, i * spacing + trail[2 * i + 1]);
        const nodeX = rootX + trail[2 * i];
        const atten = Math.exp(-k * depth);
        const nodeAngle = angle0 + x * nodeX;
        const orbU = -amplitude * omega * (x / k) * Math.sin(nodeAngle) * atten;
        const orbV = -amplitude * omega * Math.cos(nodeAngle) * atten;
        const stokesU = amplitude * amplitude * omega * k * (x / k) * atten * atten;
        flowX[i] += orbU + stokesU;
        flowY[i] += orbV;
      }
    }

    // Unsteady oceanic trade-wind gusts shared by the sail and overhead storm clouds.
    const windGust =
      0.0015 * Math.sin(0.18 * time + 0.4) +
      0.0009 * Math.sin(0.41 * time + 2.1) +
      0.0004 * Math.sin(0.83 * time + 0.9);
    const windSpeed = 1.0 + 26.0 * windGust;
    cloudTravel += dt * windSpeed;

    // Subtle restoring drag transmitted upward from the submerged zooid cluster.
    const tentaclePull = (trail[2] - trail[0]) / spacing;

    // Critically damped, silky 3-DOF buoyancy & Morison hydrodynamics:
    // smooth weightless rise and pitch with zero high-frequency jitter or overshoot.
    const heaveAcc = 24 * (lift - heave) + 10.2 * (liftRate - heaveRate);
    heaveRate += dt * heaveAcc;
    heave += dt * heaveRate;

    const pitchAcc =
      18 * (2.6 * slope - pitch) +
      8.8 * (2.6 * slopeRate - pitchRate) +
      0.42 * windGust -
      0.24 * tentaclePull;
    pitchRate += dt * pitchAcc;
    pitch += dt * pitchRate;

    const surgeAcc =
      0.85 * waterAcc +
      2.6 * (waterU - surgeRate) -
      1.8 * surge +
      0.45 * windGust +
      0.14 * tentaclePull;
    surgeRate += dt * surgeAcc;
    surge += dt * surgeRate;

    // Organic aerodynamic & hydrostatic flexing of the translucent gas-filled sail crest.
    const flexTarget = Math.max(
      -0.010,
      Math.min(0.010, 0.0018 * curvature + 0.95 * windGust - 0.065 * pitchRate)
    );
    flexRate += dt * (18 * (flexTarget - flex) - 8.2 * flexRate);
    flex += dt * flexRate;

    // Smooth hull-radiation energy envelope driving concentric capillary rings around the float.
    const radialKick = Math.min(1.0, 0.14 + Math.abs(heaveRate - liftRate) * 95 + Math.abs(pitchRate) * 14.0);
    hullEnergy += dt * (3.0 * (radialKick - hullEnergy));

    // Coupled spring-pendulum sway for the anterior blue zooid tuft under the left nose.
    const tuftRelU = tuftFlow - surgeRate - tuftSwayRate;
    const tuftAcc = 6.5 * tuftRelU - 5.2 * tuftSway - 3.6 * tuftSwayRate - 0.04 * pitchRate;
    tuftSwayRate += dt * tuftAcc;
    tuftSway += dt * tuftSwayRate;
    tuftSway = Math.max(-0.0065, Math.min(0.0065, tuftSway));

    // Gimbal-stabilized dome housing: keeps the horizon serenely calm behind UI typography
    // (eliminating vestibular conflict / seasickness) with only a whisper-gentle buoyancy breath.
    camBobRate += dt * (4.2 * (0.20 * nearLift - camBob) - 4.4 * camBobRate);
    camBob += dt * camBobRate;
    camRollRate += dt * (3.6 * (0.28 * nearSlope - camRoll) - 4.2 * camRollRate);
    camRoll += dt * camRollRate;
    camPitchRate += dt * (3.4 * (0.22 * nearFront - camPitch) - 4.0 * camPitchRate);
    camPitch += dt * camPitchRate;
    camSwayRate += dt * (2.2 * (0.09 * nearU - camSway) - 3.4 * camSwayRate);
    camSway += dt * camSwayRate;

    pose[0] = surge;
    pose[1] = heave;
    pose[2] = pitch;
    pose[3] = flex;

    camera[0] = camBob;
    camera[1] = camRoll;
    camera[2] = camPitch;
    camera[3] = camSway;

    atmosphere[0] = cloudTravel;
    atmosphere[1] = windGust;
    atmosphere[2] = hullEnergy;
    atmosphere[3] = tuftSway;

    // Exact 2D rigid attachment of the zooid/tentacle root under the colony.
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    trail[0] = surge + rootX * (cosP - 1);
    trail[1] = heave + rootX * sinP;

    // Realistic gelatinous negative buoyancy (Δρ/ρ ≈ 1.4% of G_SIM),
    // modulated gently by vertical acceleration of the float above.
    const gSub = Math.max(0.032, 0.078 - 0.08 * heaveAcc);

    // Integrate submerged 32-link gelatinous siphonophore filament:
    // low submerged tension + traveling hydrodynamic eddies + anisotropic Morison drag.
    for (let i = 1; i <= links; i++) {
      const p = i * 2;
      const prof = linkProfile[i];
      const aboveX = trail[p - 2] - trail[p];
      const belowX = i === links ? 0 : trail[p + 2] - trail[p];

      // Submerged weight tension increases toward the root; free tip has zero tension.
      const tensionX =
        (((links - i + 1) * aboveX + (links - i) * belowX) * gSub * prof.weightScale) / spacing;

      // Upper zooid cluster Euler-Bernoulli bending stiffness prevents sharp kinks
      // while leaving the lower beaded filament completely supple.
      let bendX = 0;
      if (i >= 2 && i <= links - 2) {
        const kPrev = trail[p - 4] - 2 * trail[p - 2] + trail[p];
        const kCurr = trail[p - 2] - 2 * trail[p] + trail[p + 2];
        const kNext = trail[p] - 2 * trail[p + 2] + trail[p + 4];
        bendX = -(kPrev - 2 * kCurr + kNext) * prof.stiffness * 6.5;
      }

      // Slow, silky depth-stratified subsurface current shear & gentle pelagic eddies
      // so languid S-curves glide hypnotically down the trailing filament.
      const depth = i * spacing;
      const shear = -stokesSurface * (1 - Math.exp(-3.4 * depth));
      const eddy =
        0.0034 * Math.sin(0.30 * time - depth * 5.6 + 0.4) +
        0.0019 * Math.sin(0.62 * time - depth * 10.2 + 2.0) +
        0.0007 * Math.sin(1.08 * time + depth * 14.0 + 4.1);

      const uRel = flowX[i] + shear + eddy - velX[i];
      const dragX = (prof.linearDrag + prof.quadDrag * Math.abs(uRel)) * uRel;
      const containX = -prof.contain * trail[p];

      velX[i] += dt * (tensionX + bendX + dragX + containX);

      // Gentle vertical drag coupling so the filament feels fluidly buoyant in wave orbitals.
      const vRel = 0.25 * flowY[i] - velY[i];
      velY[i] += dt * (gSub * 0.35 + prof.linearDrag * 1.4 * vRel);
    }

    // Advance positions, then run 3-pass inextensible PBD projection from root to tip
    // so segment lengths stay exact while forming organic, phase-lagged S-curves.
    for (let i = 1; i <= links; i++) {
      const p = i * 2;
      trail[p] += dt * velX[i];
      trail[p + 1] += dt * velY[i];
      // Soft excursion envelope (≤ ±18.5 px) keeps the filament clean of adjacent sunbeams.
      const limit = 0.0195;
      if (Math.abs(trail[p]) > limit) {
        trail[p] = Math.sign(trail[p]) * (limit + (Math.abs(trail[p]) - limit) * 0.25);
        velX[i] *= 0.75;
      }
    }

    const maxDx = spacing * 0.68;
    for (let iter = 0; iter < 3; iter++) {
      for (let i = 1; i <= links; i++) {
        const p = i * 2;
        const px0 = trail[p - 2];
        const py0 = trail[p - 1];
        let dx = trail[p] - px0;
        if (Math.abs(dx) > maxDx) {
          dx = Math.sign(dx) * maxDx;
          trail[p] = px0 + dx;
          velX[i] *= 0.7;
        }
        // Rest position of node i is y_rest = i * spacing; trail[p+1] stores offset Δy from rest.
        const dyTarget = Math.sqrt(Math.max(0, spacing * spacing - dx * dx)) - spacing;
        const newY = py0 + dyTarget;
        if (iter === 2) {
          velY[i] = (newY - trail[p + 1]) / dt * 0.2 + velY[i] * 0.8;
        }
        trail[p + 1] = newY;
      }
    }
  }

  // Warm up for 24 s so the swell, colony, and trailing S-wave filament start naturally in motion.
  function advance(seconds) {
    while (time + dt / 2 < seconds) step();
  }
  advance(0);
  return { advance, pose, camera, atmosphere, waves, trail };
}
