// Lengths in image heights, time in seconds. Use the same directional
// spectrum for buoyancy, underwater velocities and the GPU surface normals.
const modes = [
  [4.8, 3.9, .0088, 0],
  [-7.6, 6.5, .0037, 1.8],
  [11.4, 8.6, .00165, 3],
  [2.4, 16.7, .0011, 4.7],
  [-18.8, 5.2, .00065, .6],
].map(([x, z, amplitude, phase]) => {
  const k = Math.hypot(x, z);
  return { x, z, amplitude, phase, k, omega: Math.sqrt(.085 * k) };
});

const dt = 1 / 120;
const links = 24;
const spacing = .61 / links;
const rootX = (1150 - 1219) / 941;

// Least-squares fit over the waterplane. Integrate each sinusoid over
// [-radius, radius] so small waves contribute less to heave and pitch.
const hull = modes.map(({ x }) => {
  const radius = (1441 - 998) / (2 * 941);
  const a = x * radius;
  const mean = Math.sin(a) / a;
  return { mean, slope: 3 * (mean - Math.cos(a)) / (radius * a) };
});

export function createSwell() {
  const waves = new Float32Array(modes.length * 4);
  const pose = new Float32Array(3);
  const camera = new Float32Array(2);
  const trail = new Float32Array((links + 1) * 2);
  const velocity = new Float64Array(links + 1);
  const flow = new Float64Array(links + 1);
  const decay = modes.map(({ k }) => Math.exp(-k * spacing));
  let heave = 0, pitch = 0, heaveRate = 0, pitchRate = 0;
  let time = -18;

  function step() {
    time += dt;
    let lift = 0, slope = 0, drift = 0, bob = 0, roll = 0;
    flow.fill(0);
    for (let j = 0; j < modes.length; j++) {
      const { x, z, amplitude, phase, k, omega } = modes[j];
      const angle = phase - omega * time;
      waves[4*j] = x;
      waves[4*j+1] = z;
      waves[4*j+2] = amplitude;
      waves[4*j+3] = angle;
      const orbit = amplitude * Math.cos(angle);
      lift += amplitude * Math.sin(angle) * hull[j].mean;
      slope += orbit * hull[j].slope;
      drift += orbit * x / k * hull[j].mean;
      const near = angle - .19*z - .32*x;
      bob += amplitude * Math.sin(near);
      roll += amplitude * x * Math.cos(near);
      let speed = amplitude * omega * x / k * Math.sin(angle + x*rootX);
      for (let i = 1; i <= links; i++) {
        speed *= decay[j];
        flow[i] += speed;
      }
    }
    camera[0] = .21 * bob;
    camera[1] = .045 * roll;
    // Damped buoyancy and restoring torque, with faster vertical response.
    heaveRate += dt * (36 * (lift - heave) - 9 * heaveRate);
    pitchRate += dt * (19 * (slope - pitch) - 6.8 * pitchRate);
    heave += dt * heaveRate;
    pitch += dt * pitchRate;
    pose[0] = drift;
    pose[1] = heave;
    pose[2] = pitch;

    // Small-angle hanging cable. Tension at each joint is proportional
    // to the submerged weight below it. The free tip has zero end load.
    trail[0] = drift;
    trail[1] = heave + rootX * pitch;
    for (let i = 1; i <= links; i++) {
      const p = i * 2;
      const above = trail[p-2] - trail[p];
      const below = i === links ? 0 : trail[p+2] - trail[p];
      const tension = ((links-i+1)*above + (links-i)*below) * .82 / spacing;
      const current = .0014 * Math.sin(.29*time + i*spacing*2);
      velocity[i] += dt * (tension + 2.8 * (flow[i] + current - velocity[i]));
    }
    for (let p = 2; p < trail.length; p += 2) {
      trail[p] += dt * velocity[p/2];
      const dx = trail[p] - trail[p-2];
      trail[p+1] = trail[p-1] + Math.sqrt(Math.max(0, spacing**2 - dx**2)) - spacing;
    }
  }

  // Start in motion, with the tail already settled into the current.
  function advance(seconds) {
    while (time + dt/2 < seconds) step();
  }
  advance(0);
  return { advance, pose, camera, waves, trail };
}
