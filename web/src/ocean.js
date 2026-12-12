import { createSwell } from "./swell.js";
import common from "./ocean.glsl?raw";
import vertex from "./ocean.vert?raw";
import fragment from "./ocean.frag?raw";

// Normalized scene coordinates. The two profiles below use source pixels
// (1672 × 941). Sample the near waterline every 1/32 of the image width
// and the float contact every 1/8 of the span between its tips.
const blue = {
  line: [364, 363, 367, 367, 365, 359, 354, 354, 358, 360, 363, 365, 366, 364, 358, 352, 348, 348, 351, 353, 354, 354, 355, 354, 353, 354, 357, 356, 354, 352, 349, 348, 348],
  tips: [998, 1441], contact: [327, 336, 333, 333, 335, 337, 339, 341, 339],
  water: [.729, .377, .137, 1], sky: [.066, 1],
  crest: [.708, .313, .118, .089], bladder: [.735, .354, .14, .108],
  shadow: [.592, .745], sourceX: .611,
};

function programFor(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, common + "\n" + source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader));
    }
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  gl.useProgram(program);
  return program;
}

export function animateOcean(image, toggle) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!gl) return;
  const program = programFor(gl);
  const swell = createSwell();
  const waves = gl.getUniformLocation(program, "waves[0]");
  const pose = gl.getUniformLocation(program, "pose");
  const camera = gl.getUniformLocation(program, "camera");
  const trail = gl.getUniformLocation(program, "trail[0]");
  const particles = gl.getUniformLocation(program, "particles");
  const height = gl.getUniformLocation(program, "heightPx");
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
  const time = gl.getUniformLocation(program, "time");
  const scene = gl.getUniformLocation(program, "scene");
  const skyLimits = gl.getUniformLocation(program, "skyLimits");
  const crest = gl.getUniformLocation(program, "crest");
  const bladder = gl.getUniformLocation(program, "bladder");
  const shadow = gl.getUniformLocation(program, "shadow");
  const line = gl.getUniformLocation(program, "waterline[0]");
  const tips = gl.getUniformLocation(program, "tips");
  const contact = gl.getUniformLocation(program, "contactLine[0]");
  const sourceX = gl.getUniformLocation(program, "sourceX");
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
    gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
  }

  image.after(canvas);
  let frame, last, elapsed = 0;
  let visible = true, paused = false, ready = false;
  function paint() {
    swell.advance(elapsed);
    gl.uniform4fv(waves, swell.waves);
    gl.uniform3fv(pose, swell.pose);
    gl.uniform2fv(camera, swell.camera);
    gl.uniform2fv(trail, swell.trail);
    gl.uniform1f(time, elapsed);
    gl.uniform1i(particles, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    gl.uniform1i(particles, 1);
    gl.drawArrays(gl.POINTS, 0, 1750);
    gl.disable(gl.BLEND);
  }
  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (now - last < 8) return;
    elapsed += Math.min(now - last, 100) / 1000;
    last = now;
    paint();
  }
  function sync() {
    cancelAnimationFrame(frame);
    canvas.hidden = toggle.hidden = reduced.matches || !ready;
    if (canvas.hidden || !visible || document.hidden) return;
    paint();
    last = performance.now();
    if (!paused) frame = requestAnimationFrame(tick);
  }
  function upload() {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.uniform1fv(line, blue.line);
    gl.uniform2fv(tips, blue.tips);
    gl.uniform1fv(contact, blue.contact);
    gl.uniform4fv(crest, blue.crest);
    gl.uniform4fv(bladder, blue.bladder);
    gl.uniform2fv(shadow, blue.shadow);
    gl.uniform1f(sourceX, blue.sourceX);
    gl.uniform4fv(scene, blue.water);
    gl.uniform2fv(skyLimits, blue.sky);
    ready = true;
    sync();
  }
  new ResizeObserver(() => {
    const scale = Math.min(1, devicePixelRatio * Math.max(image.clientWidth / 1672, image.clientHeight / 941));
    canvas.width = Math.round(1672 * scale);
    canvas.height = Math.round(941 * scale);
    gl.uniform1f(height, canvas.height);
    gl.viewport(0, 0, canvas.width, canvas.height);
    sync();
  }).observe(image);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(image);
  toggle.addEventListener("click", () => {
    paused = !paused;
    toggle.classList.toggle("paused", paused);
    toggle.setAttribute("aria-label", paused ? "Resume motion" : "Pause motion");
    sync();
  });
  document.addEventListener("visibilitychange", sync);
  reduced.addEventListener("change", sync);
  canvas.addEventListener("webglcontextlost", () => {
    ready = false;
    sync();
  });
  image.addEventListener("load", upload);
  if (image.complete && image.naturalWidth) upload();
}
