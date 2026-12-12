// Lengths are in image heights (H ≈ 0.30 m for a ~14 cm Physalia float),
// time in seconds, screen +y downward. One shared directional gravity-wave
// spectrum drives buoyancy, orbital flow, Stokes drift, and GPU optics.
const G_EFF = 1.25;
const SIGMA_EFF = 0.000045;

const modes = [
  [0.85, 0.60, 0.0076, 0.0],
  [-1.65, 1.35, 0.0042, 1.8],
  [3.40, 2.40, 0.0022, 3.1],
  [-5.60, 4.20, 0.0012, 4.7],
  [2.10, 11.2, 0.00070, 0.6],
  [-13.5, 6.80, 0.00040, 2.4],
].map(([x, z, amplitude, phase]) => {
  const k = Math.hypot(x, z);
  const omega = Math.sqrt((G_EFF + SIGMA_EFF * k * k) * k);
  return { x, z, amplitude, phase, k, omega };
});

const dt = 1 / 120;
const links = 24;
const length = 0.59;
const spacing = length / links;
const rootX = (1150 - 1219) / 941;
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

// Tapered tentacle parameters: links 1..5 are the thicker zooid cluster;
// links 6..24 transition into the delicate, high-drag beaded fishing filament.
const linkProfile = Array.from({ length: links + 1 }, (_, i) => {
  const s = i / links;
  const cluster = Math.max(0, 1 - s / 0.28);
  return {
    linearDrag: 2.2 + 3.6 * (1 - cluster * 0.65),
    quadDrag: 18 + 42 * (1 - cluster * 0.7),
    stiffness: 0.45 * cluster * cluster + 0.025,
    weightScale: 0.68 + 0.55 * cluster,
  };
});

export function createSwell() {
  const waves = new Float32Array(modes.length * 4);
  const pose = new Float32Array(4); // surge, heave, pitch, elastic flex
  const camera = new Float32Array(3); // bob parallax, rigid roll, rigid pitch
  const atmosphere = new Float32Array(4); // integrated cloud travel, wind gust, mean speed, reserved
  const trail = new Float32Array((links + 1) * 2);
  const velX = new Float64Array(links + 1);
  const flowX = new Float64Array(links + 1);

  let surge = 0, surgeRate = 0;
  let heave = 0, heaveRate = 0;
  let pitch = 0, pitchRate = 0;
  let flex = 0, flexRate = 0;
  let camBob = 0, camBobRate = 0;
  let camRoll = 0, camRollRate = 0;
  let camPitch = 0, camPitchRate = 0;
  let cloudTravel = -18;
  let time = -18;

  function step() {
    time += dt;
    let lift = 0, liftRate = 0;
    let slope = 0, slopeRate = 0;
    let waterU = 0, waterAcc = 0;
    let curvature = 0;
    let nearLift = 0, nearSlope = 0, nearFront = 0;
    let stokesSurface = 0;

    flowX.fill(0);

    for (let j = 0; j < modes.length; j++) {
      const { x, z, amplitude, phase, k, omega } = modes[j];
      const angle = phase - omega * time;
      waves[4 * j] = x;
      waves[4 * j + 1] = z;
      waves[4 * j + 2] = amplitude;
      waves[4 * j + 3] = angle;

      const s = Math.sin(angle);
      const c = Math.cos(angle);
      const { mean, slope: hSlope, curv } = hull[j];

      // Surface elevation eta = A*sin(angle) (+y downward, crest at sin = -1).
      // Orbital velocity u_x = -A*omega*(kx/k)*sin(angle) (forward at crest).
      lift += amplitude * s * mean;
      liftRate += -amplitude * omega * c * mean;
      slope += amplitude * c * hSlope;
      slopeRate += amplitude * omega * s * hSlope;
      waterU += -amplitude * omega * (x / k) * s * mean;
      waterAcc += amplitude * omega * omega * (x / k) * c * mean;
      curvature += amplitude * s * curv;
      stokesSurface += amplitude * amplitude * omega * k * (x / k);

      // Wave state at the photographer's dome port in front of the colony.
      const near = angle - 0.24 * z - 0.28 * x;
      nearLift += amplitude * Math.sin(near);
      nearSlope += amplitude * x * Math.cos(near);
      nearFront += amplitude * z * Math.cos(near);

      // Deep-water orbital flow + Stokes drift sampled at each link's position.
      for (let i = 1; i <= links; i++) {
        const depth = Math.max(0.005, i * spacing + trail[2 * i + 1]);
        const nodeX = rootX + trail[2 * i];
        const atten = Math.exp(-k * depth);
        const nodeAngle = angle + x * nodeX;
        const orbU = -amplitude * omega * (x / k) * Math.sin(nodeAngle) * atten;
        const stokesU = amplitude * amplitude * omega * k * (x / k) * atten * atten;
        flowX[i] += orbU + stokesU;
      }
    }

    // Subtle unsteady ocean breeze gusts acting on both the raised pneumatophore sail
    // and the overhead storm-cloud advection (shared atmospheric wind field).
    const windGust =
      0.0022 * Math.sin(0.31 * time + 0.4) +
      0.0014 * Math.sin(0.73 * time + 2.1) +
      0.0007 * Math.sin(1.47 * time + 0.9);
    const windSpeed = 1.0 + 38.0 * windGust;
    cloudTravel += dt * windSpeed;

    // Subtle restoring drag transmitted upward from the submerged zooid/tentacle root.
    const tentaclePull = (trail[2] - trail[0]) / spacing;

    // 3-DOF damped buoyancy & Morison hydrodynamics with RELATIVE velocity damping.
    // Gas-filled float has crisp hydrostatic heave stiffness and fluid pitch response.
    const heaveAcc = 44 * (lift - heave) + 11.5 * (liftRate - heaveRate);
    heaveRate += dt * heaveAcc;
    heave += dt * heaveRate;

    const pitchAcc =
      26 * (slope - pitch) +
      8.6 * (slopeRate - pitchRate) +
      0.38 * windGust -
      0.42 * tentaclePull;
    pitchRate += dt * pitchAcc;
    pitch += dt * pitchRate;

    // Surge: Froude-Krylov wave acceleration + water drag relative to orbital flow
    // + light wind push + soft camera-tracking station-keeping spring.
    const surgeAcc =
      1.35 * waterAcc +
      3.8 * (waterU - surgeRate) -
      1.9 * surge +
      0.55 * windGust +
      0.24 * tentaclePull;
    surgeRate += dt * surgeAcc;
    surge += dt * surgeRate;

    // Subtle organic hydrostatic/aerodynamic flexing of the thin gas bladder.
    const flexTarget = Math.max(-0.012, Math.min(0.012, 0.0018 * curvature + 0.9 * windGust - 0.06 * pitchRate));
    flexRate += dt * (32 * (flexTarget - flex) - 9.5 * flexRate);
    flex += dt * flexRate;

    // Photographer's housing buoying in the same swell: heavily low-pass damped
    // for natural handheld water-level stabilization (bob parallax + rigid roll/pitch).
    camBobRate += dt * (8.5 * (0.24 * nearLift - camBob) - 5.2 * camBobRate);
    camBob += dt * camBobRate;
    camRollRate += dt * (7.2 * (0.18 * nearSlope - camRoll) - 4.8 * camRollRate);
    camRoll += dt * camRollRate;
    camPitchRate += dt * (6.5 * (0.09 * nearFront - camPitch) - 4.6 * camPitchRate);
    camPitch += dt * camPitchRate;

    pose[0] = surge;
    pose[1] = heave;
    pose[2] = pitch;
    pose[3] = flex;
    camera[0] = camBob;
    camera[1] = camRoll;
    camera[2] = camPitch;
    atmosphere[0] = cloudTravel;
    atmosphere[1] = windGust;
    atmosphere[2] = windSpeed;
    atmosphere[3] = 0;

    // Exact 2D rigid attachment of the zooid/tentacle root under the colony.
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    trail[0] = surge + rootX * (cosP - 1);
    trail[1] = heave + rootX * sinP;

    // Effective submerged gravity modulated slightly by float vertical acceleration.
    const gSub = Math.max(0.18, 0.56 - 0.45 * heaveAcc);

    // Submerged inextensible filament with tapered Morison drag (linear + quadratic),
    // depth-varying current shear (relative to wind-driven colony drift), and upper stiffness.
    for (let i = 1; i <= links; i++) {
      const p = i * 2;
      const prof = linkProfile[i];
      const above = trail[p - 2] - trail[p];
      const below = i === links ? 0 : trail[p + 2] - trail[p];

      // Submerged weight tension increases toward the root; free tip has zero tension.
      const tension = (((links - i + 1) * above + (links - i) * below) * gSub * prof.weightScale) / spacing;

      // Subtle Euler-Bernoulli bending resistance in the upper zooid cluster
      // prevents sharp kinks (negative biharmonic stencil: restoring).
      let bend = 0;
      if (i >= 2 && i <= links - 2) {
        const kPrev = trail[p - 4] - 2 * trail[p - 2] + trail[p];
        const kCurr = trail[p - 2] - 2 * trail[p] + trail[p + 2];
        const kNext = trail[p] - 2 * trail[p + 2] + trail[p + 4];
        bend = -(kPrev - 2 * kCurr + kNext) * prof.stiffness * 8;
      }

      // Gentle depth-stratified subsurface current & turbulent eddy undulations.
      const depth = i * spacing;
      const shear = -stokesSurface * (1 - Math.exp(-3.2 * depth));
      const eddy =
        0.0020 * Math.sin(0.37 * time + depth * 4.4) +
        0.0011 * Math.sin(0.89 * time - depth * 7.8 + 1.3);

      const uRel = flowX[i] + shear + eddy - velX[i];
      const drag = (prof.linearDrag + prof.quadDrag * Math.abs(uRel)) * uRel;
      velX[i] += dt * (tension + bend + drag);
    }

    // Integrate positions and project inextensible segment length cleanly.
    const maxDx = spacing * 0.72;
    for (let i = 1; i <= links; i++) {
      const p = i * 2;
      trail[p] += dt * velX[i];
      let dx = trail[p] - trail[p - 2];
      if (Math.abs(dx) > maxDx) {
        dx = Math.sign(dx) * maxDx;
        trail[p] = trail[p - 2] + dx;
        velX[i] *= 0.6;
      }
      trail[p + 1] = trail[p - 1] + Math.sqrt(Math.max(0, spacing * spacing - dx * dx)) - spacing;
    }
  }

  // Warm up for 18 s so the colony and trailing filament start naturally in motion.
  function advance(seconds) {
    while (time + dt / 2 < seconds) step();
  }
  advance(0);
  return { advance, pose, camera, atmosphere, waves, trail };
}
