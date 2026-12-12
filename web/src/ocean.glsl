#version 300 es
precision highp float;
uniform float time;
uniform vec4 scene; // centre x, waterline, half length, daylight
uniform vec2 shadow; // submerged colony's horizontal extent in texture space
uniform float sourceX;
uniform bool particles;
const float crop = .955;
const float aspect = 1672.0 / 941.0;
uniform vec4 waves[5]; // horizontal wave vector, amplitude, current phase
uniform vec3 pose; // surge, heave, pitch
uniform vec2 camera; // bob and roll

vec3 swell(vec2 p) {
  vec3 sea = vec3(0.);
  for (int i=0; i<5; ++i) {
    vec4 w = waves[i];
    float angle = dot(w.xy,p) + w.w;
    sea += w.z * vec3(sin(angle), w.xy*cos(angle));
  }
  return sea;
}

float viewpoint(float x) {
  return camera.x + camera.y * (x-.5)*aspect;
}

// Light enters through gaps in the surface behind the colony. Project each
// soft shaft from the same source, widening the penumbra with depth.
float shaft(float offset, float width) {
  float r = offset / width;
  return exp(-r*r);
}

vec3 scattering(vec2 frame, vec2 sampleUV, vec3 sea) {
  float depth = frame.y + viewpoint(frame.x) - scene.y - sea.x;
  float edge = max(shadow.x - sampleUV.x, sampleUV.x - shadow.y);
  float visibility = smoothstep(0., .045, edge);
  // Refract the incident light at the local surface normal. Height is
  // positive downwards, as are the image coordinates.
  vec3 normal = normalize(vec3(sea.yz, -1.));
  vec3 incident = normalize(vec3((frame.x-sourceX)*aspect, .18, .65));
  vec3 ray = refract(incident, normal, 1./1.333);
  float path = depth / ray.z;
  vec3 transmission = smoothstep(.032, .095, depth) * exp(-vec3(7.5,4.8,3.8)*path);
  float spread = .65 + depth;
  float u = (frame.x - sourceX) * aspect / spread;
  float deflection = depth * (ray.x/ray.z - incident.x/incident.z*.75) / spread;
  u -= deflection;
  float rays = .46*shaft(u-.46, .068)
             + .24*shaft(u-.38, .024)
             + .13*shaft(u-.62, .055)
             + .21*shaft(u+.45, .082)
             + .09*shaft(u+.54, .028);
  vec3 tint = mix(vec3(.65,.55,.37), vec3(.16,.54,.78), scene.w);
  // Slope changes alter the footprint of a shaft on the scattering layer.
  float focus = clamp(1. + 2.4*sea.z - 1.5*sea.y, .68, 1.32);
  return tint * focus * rays * .36 * visibility * transmission * scene.w;
}
