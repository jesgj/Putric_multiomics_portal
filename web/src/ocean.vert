uniform float heightPx;
out vec2 uv;
flat out vec3 radiance;
flat out vec3 optics;

// Stable identities across frames and resizes, without per-frame CPU uploads.
float randomValue(uint seed) {
  uint n = uint(gl_VertexID) * 747796405u + seed * 2891336453u;
  n = ((n >> ((n >> 28u) + 4u)) ^ n) * 277803737u;
  return float((n >> 22u) ^ n) / 4294967296.;
}

void main() {
  if (!particles) {
    vec2 p = vec2(gl_VertexID == 1 ? 2. : 0., gl_VertexID == 2 ? 2. : 0.);
    uv = vec2(p.x, 1.-p.y);
    gl_Position = vec4(p*2.-1.,0.,1.);
    return;
  }

  // Distances are relative to the focal plane of the colony at z = 1.
  float z = .36 + 1.94*pow(randomValue(1u), .69);
  float grain = randomValue(2u);
  float phase = 6.2831853*randomValue(3u);
  bool air = randomValue(4u) < .045;
  float radius = .38 + .93*grain*grain;
  // Buoyant bubbles rise faster than the weakly settling organic matter.
  float settling = air ? -.018 : .0016;
  float speed = settling * radius*radius + .00075*(randomValue(5u)-.5);
  float depth = .82*fract(randomValue(6u) + speed*time/(.82*z)) - .08;
  float drift = .003 + .002*sin(3.*z) + .001*randomValue(7u);
  float x = 1.16*fract(randomValue(8u) + time*drift/(1.16*z)) - .08;

  // Horizontal and vertical orbital motion share the swell's phase. Both
  // diminish below the surface. The varying distance gives camera parallax.
  float worldX = (x-scene.x)*aspect*z;
  vec3 motion = vec3(0.);
  for (int i=0; i<5; ++i) {
    vec4 w = waves[i];
    float angle = dot(w.xy,vec2(worldX,z-1.)) + w.w;
    float orbit = w.z*exp(-length(w.xy)*max(depth*z,0.));
    motion += orbit*vec3(normalize(w.xy)*cos(angle),sin(angle));
  }
  motion.x += .0014/.29*(cos(2.*depth)-cos(.29*time+2.*depth));
  vec2 frame = vec2(scene.x,scene.y) + vec2(worldX+motion.x,depth*z+motion.z)
             / (vec2(aspect,1.)*(z+motion.y));
  frame.y -= viewpoint(frame.x);
  uv = (frame-.5)/crop+.5;
  gl_Position = vec4(uv.x*2.-1.,1.-uv.y*2.,0.,1.);

  // Conserve apparent energy as defocus spreads a particle across pixels.
  float px = heightPx/941.;
  float size = radius*px/z;
  float blur = 2.15*px*abs(1.-1./z);
  float width = sqrt(size*size + blur*blur + .29);
  gl_PointSize = 4.4*width;
  float focus = size*size/(width*width);
  optics = vec3(focus, air ? 1. : 0., phase+(.12+.26*grain)*time+motion.x*22.);

  vec3 sea = swell(vec2((frame.x-scene.x)*aspect,0.));
  vec3 direct = scattering(frame,frame,sea);
  vec3 ambient = mix(vec3(.13,.16,.17),vec3(.11,.23,.31),scene.w);
  float edge = max(shadow.x-frame.x,frame.x-shadow.y);
  float occlusion = mix(1.,smoothstep(-.02,.04,edge),smoothstep(.85,1.08,z));
  float fade = smoothstep(.036,.09,depth) * (1.-smoothstep(.56,.71,depth));
  float attenuation = exp(-.48*z-2.6*max(depth,0.));
  float glimmer = .8 + .2*cos(2.*optics.z + 7.*sea.y);
  float exposure = mix(.45, 1., smoothstep(.29,.57,frame.x));
  radiance = (ambient + 6.*direct) * attenuation * fade * occlusion
           * exposure * focus * glimmer * (air ? 3.8 : 2.7);
}
