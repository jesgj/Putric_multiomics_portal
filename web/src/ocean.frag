uniform sampler2D photo;
uniform vec2 skyLimits;
in vec2 uv;
flat in vec3 radiance;
flat in vec3 optics;
out vec4 pixel;

uniform vec4 crest; // ellipse enclosing the raised portion of the sail
uniform vec4 bladder; // ellipse enclosing the lower float
uniform float waterline[33];
uniform float contactLine[9];
uniform vec2 tips;
uniform vec2 trail[25];

// Short wind waves. A weak surface tension term speeds up the finest ripples.
vec3 wave(vec2 p, vec2 k, float amplitude, float phase) {
  float omega = sqrt((.085 + .000003*dot(k,k))*length(k));
  float angle = dot(k,p) - omega*time + phase;
  return amplitude * vec3(sin(angle), k * cos(angle));
}

// Advect two overlapping samples so the cloud bank can travel continuously.
vec3 sky(vec2 p, float mask) {
  float a = fract(time / 29.);
  float b = fract(a + .5);
  vec2 wind = vec2(.076 + .02 * sin(13.*p.y), -.008) * mask;
  return mix(texture(photo, p - (a-.5)*wind).rgb,
             texture(photo, p - (b-.5)*wind).rgb, smoothstep(0.,1.,abs(2.*a-1.)));
}

float outsideFloat(vec2 point, vec4 ellipse) {
  return smoothstep(1., 1.24, length((point - ellipse.xy) / ellipse.zw));
}

// Smooth interpolation keeps the foreground wave continuous at sample joins.
float lineHeight(float u) {
  float index = clamp(u * 32., 0., 31.9999);
  int i = int(index);
  float f = fract(index);
  float a = waterline[max(0,i-1)], b = waterline[i];
  float c = waterline[i+1], d = waterline[min(32,i+2)];
  return b + .5*f*((c-a) + f*((2.*a-5.*b+4.*c-d) + f*(3.*(b-c)+d-a)));
}

vec3 interfaceLight(vec2 q, vec3 sea, float relativeHeight) {
  vec2 size = vec2(1672.,941.);
  vec2 px = q * size;
  float edge = lineHeight(q.x);
  float along = clamp((px.x-tips.x)/(tips.y-tips.x),0.,1.);
  int i = min(7,int(8.*along));
  float base = mix(contactLine[i],contactLine[i+1],8.*along-float(i));
  float span = smoothstep(tips.x-5.,tips.x+9.,px.x)
             * (1.-smoothstep(tips.y-9.,tips.y+5.,px.x));

  // Short capillary waves ride on the swell. Pin them at the float, leaving
  // the nearer strip of water free to move relative to the animal.
  float distanceToLip = px.y-edge;
  vec2 pos = vec2(q.x*aspect, distanceToLip*.004);
  pos.x += .003*sin(dot(pos,vec2(12.,17.))-.83*time);
  vec3 ripple = wave(pos,vec2(24.,18.),.00155,1.)
              + wave(pos,vec2(-47.,31.),.00065,2.)
              + wave(pos,vec2(97.,62.),.00024,.4)
              + wave(pos,vec2(-132.,156.),.00011,3.8)
              + wave(pos,vec2(211.,104.),.000065,1.3);
  float pin = mix(1.,smoothstep(0.,max(5.,edge-base),px.y-base),span);
  float nearEdge = 1.-smoothstep(5.,37.,abs(distanceToLip));
  // Limit the relative movement where the visible ribbon is narrow.
  float travel = min(5., max(1.,.23*(edge-base)));
  float offset = travel*tanh((relativeHeight+ripple.x)*941./travel)*nearEdge*pin;
  float depth = px.y-edge-offset;
  vec3 n = normalize(vec3(-sea.yz-ripple.yz,1.));
  vec3 eye = normalize(vec3((.5-q.x)*.35,-1.,.12));
  float fresnel = .02 + .98*pow(1.-clamp(dot(eye,n),0.,1.),5.);
  vec2 samplePx = px - vec2(0.,offset);
  float exposed = smoothstep(0.,6.,-depth)*nearEdge*pin;
  samplePx.x -= exposed*(ripple.y*34. + sea.y*15.);
  // Only the submerged side of the lip refracts the underlying image.
  float below = smoothstep(.0,5.,depth)*(1.-smoothstep(6.,26.,depth));
  samplePx += vec2(n.x*19.,n.y*11.)*below;
  vec3 color = texture(photo,samplePx/size).rgb;

  // A compressed, broken reflection of the actual sail and sky on the
  // exposed water between the point of contact and the lens.
  float wet = exposed;
  float mirror = mix(edge-24.,base,span);
  vec2 reflected = vec2(px.x+84.*n.x,mirror-abs(px.y-mirror)*1.6-8.+75.*n.y);
  vec3 reflection = texture(photo,reflected/size).rgb;
  float sparkle = smoothstep(-.04,.08,n.y);
  color = mix(color,reflection,wet*fresnel*(.09+.23*sparkle));

  // A narrow meniscus climbs the two ends of the float. Use local sky
  // colours so the highlights inherit the temperature of each scene.
  float endDistance = min(abs(px.x-tips.x),abs(px.x-tips.y));
  float rim = px.y-base+3.*exp(-endDistance*.16);
  float highlight = span*shaft(rim,1.6)*(.05+.21*sparkle);
  vec3 skyLight = texture(photo,vec2(q.x+.08*n.x,scene.y-.235)).rgb;
  color += (skyLight+.18)*highlight*(1.-color);
  // Grazing reflections break into small glints as facets turn. Modulate
  // existing highlights rather than drawing a bright line across the lens.
  float glint = shaft(n.y-.055, .034)*shaft(n.x+.02,.075);
  float bright = smoothstep(.32,.86,color.b);
  color += (1.-color)*skyLight*glint*bright*(.52*wet+.13*shaft(depth,2.));
  color *= 1.-.12*shaft(depth-3.,3.);
  return color;
}

// Soft point-spread function for suspended sediment. In-focus air bubbles
// have a dark centre and a small crescent on the side facing the surface.
vec3 particleLight() {
  vec2 p = gl_PointCoord * 2. - 1.;
  float r = length(p);
  float focus = optics.x;
  float profile = exp(-4.6*r*r);
  if (optics.y > .5) {
    float rim = shaft(r-.49, .19);
    float glint = exp(-26.*dot(p-vec2(.18,-.4),p-vec2(.18,-.4)));
    profile = mix(profile, .43*rim + glint, focus);
  } else {
    vec2 axis = vec2(cos(optics.z),sin(optics.z));
    float stretch = dot(p,axis);
    profile *= exp(-4.*focus*stretch*stretch);
  }
  return radiance * profile * (1.-smoothstep(.75,1.,r));
}

void main() {
  if (particles) {
    pixel = vec4(particleLight(), 0.);
    return;
  }
  vec2 pivot = scene.xy;
  vec2 frame = (uv - .5) * crop + .5;
  vec2 p = frame;
  p.y += viewpoint(p.x);
  float x = (p.x - pivot.x)*aspect - pose.x;
  float y = p.y - pivot.y;
  float offshore = smoothstep(scene.z*aspect,scene.z*aspect+.14,abs(x));
  vec3 sea = swell(vec2(x,0.));
  float rigid = pose.y + pose.z*x;
  float contact = mix(rigid, sea.x, offshore);
  float h = y-contact;
  float surface = 1.-smoothstep(.035,.14,abs(h));
  float body = (1.-offshore)*(1.-smoothstep(.16,.25,-h))*(1.-smoothstep(.06,.17,h));
  vec2 q = p;
  q.y -= contact * max(surface,body);
  q.x -= body * (pose.x - pose.z*h)/aspect;

  // Attach at the main growth zone. Transfer load gradually from the
  // compact cluster to the flexible fishing tentacle, keeping its length.
  if (h > .012 && abs(x+.073)<.16) {
    float index = clamp((y-trail[0].y)*24./.61,0.,23.9999);
    int i = int(index);
    vec2 shift = mix(trail[i],trail[i+1],fract(index));
    float mask = 1.-smoothstep(.074,.16,abs(x+.073));
    q = mix(q, p-shift/vec2(aspect,1.), mask*smoothstep(.012,.103,h));
  }

  vec3 color = texture(photo,q).rgb;
  if (abs(h)<.105) {
    float weight = 1.-smoothstep(.085,.105,abs(h));
    vec3 nearSea = swell(vec2(x,-.115));
    color = mix(color,interfaceLight(q,nearSea,.52*(nearSea.x-contact)),weight);
  }
  // Existing specular points on the transparent float catch light as
  // the hull rolls. Preserve the clear interior and dark silhouette.
  if (h < -.025 && h > -.16 && abs(x)<.24) {
    float specular = smoothstep(.53,.95,color.g);
    float turn = sin(q.x*87.+q.y*42.+pose.z*49.+sea.z*19.);
    color += specular * turn * .105 * (1.-smoothstep(.12,.16,-h));
  }
  // Composite the sky in fixed frame coordinates, before any camera or wave
  // displacement. Leave a feathered margin around the sail and the horizon.
  float altitude = pivot.y - frame.y;
  if (altitude > skyLimits.x) {
    float clearSky = outsideFloat(frame,crest) * outsideFloat(frame,bladder);
    float background = smoothstep(skyLimits.x, skyLimits.x+.034, altitude) * clearSky;
    float wind = background * smoothstep(.0,.08,frame.x)
               * (1.-smoothstep(skyLimits.y-.06,skyLimits.y,frame.x));
    color = mix(color, sky(frame, wind), background);
  }
  if (frame.y > pivot.y + .032) color += scattering(frame, q, sea);
  pixel = vec4(color,1.);
}
