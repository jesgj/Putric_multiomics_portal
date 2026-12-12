import { createSwell } from "./swell.js";
import common from "./ocean.glsl?raw";
import vertex from "./ocean.vert?raw";
import fragment from "./ocean.frag?raw";

// Normalized scene coordinates. The profiles below use source pixels (1672 × 941).
// Sample the near waterline and distant horizon every 1/32 of the image width,
// and the float contact every 1/8 of the span between its tips.
const blue = {
  line: [364, 363, 367, 367, 365, 359, 354, 354, 358, 360, 363, 365, 366, 364, 358, 352, 348, 348, 351, 353, 354, 354, 355, 354, 353, 354, 357, 356, 354, 352, 349, 348, 348],
  horizon: [317, 319, 320, 322, 323, 325, 324, 328, 332, 332, 329, 326, 326, 327, 327, 325, 327, 328, 322, 325, 324, 325, 323, 321, 318, 318, 320, 315, 308, 305, 302, 298, 301],
  tips: [998, 1441],
  contact: [327, 336, 333, 333, 335, 337, 339, 341, 339],
  water: [0.729, 0.377, 0.137, 1],
  sailBox: [984 / 1672, 212 / 941, 472 / 1672, 148 / 941],
  shadow: [0.634, 0.742],
  source: [0.7306, 0.0935],
};

const PARTICLE_COUNT = 1350;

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

function createTexture(gl, unit, mipmap) {
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
    gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
  }
  return tex;
}

export function animateOcean(image, toggle) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl) return;

  const swell = createSwell();
  let uniforms;
  let textures;

  const baseSrc = image.currentSrc || image.src;
  const skyImage = new Image();
  skyImage.decoding = "async";
  skyImage.src = new URL("physalia-sky.webp", baseSrc).href;

  const maskImage = new Image();
  maskImage.decoding = "async";
  maskImage.src = new URL("physalia-sail-mask.png", baseSrc).href;

  function initGl() {
    const program = programFor(gl);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    const pointRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
    const maxPoint = Math.min(44, pointRange ? pointRange[1] : 44);

    uniforms = {
      photo: gl.getUniformLocation(program, "photo"),
      skyPlate: gl.getUniformLocation(program, "skyPlate"),
      sailMask: gl.getUniformLocation(program, "sailMask"),
      waves: gl.getUniformLocation(program, "waves[0]"),
      pose: gl.getUniformLocation(program, "pose"),
      camera: gl.getUniformLocation(program, "camera"),
      atmosphere: gl.getUniformLocation(program, "atmosphere"),
      trail: gl.getUniformLocation(program, "trail[0]"),
      particles: gl.getUniformLocation(program, "particles"),
      height: gl.getUniformLocation(program, "heightPx"),
      maxPointSize: gl.getUniformLocation(program, "maxPointSize"),
      time: gl.getUniformLocation(program, "time"),
      scene: gl.getUniformLocation(program, "scene"),
      sailBox: gl.getUniformLocation(program, "sailBox"),
      shadow: gl.getUniformLocation(program, "shadow"),
      line: gl.getUniformLocation(program, "waterline[0]"),
      horizon: gl.getUniformLocation(program, "horizonLine[0]"),
      tips: gl.getUniformLocation(program, "tips"),
      contact: gl.getUniformLocation(program, "contactLine[0]"),
      source: gl.getUniformLocation(program, "source"),
    };

    gl.uniform1f(uniforms.maxPointSize, maxPoint);
    gl.uniform1i(uniforms.photo, 0);
    gl.uniform1i(uniforms.skyPlate, 1);
    gl.uniform1i(uniforms.sailMask, 2);

    textures = {
      photo: createTexture(gl, 0, true),
      skyPlate: createTexture(gl, 1, true),
      sailMask: createTexture(gl, 2, false),
    };
  }

  initGl();
  image.after(canvas);

  let frame, last, elapsed = 0;
  let visible = true, paused = false, ready = false;

  function paint() {
    if (!canvas.width || !canvas.height) return;
    swell.advance(elapsed);
    gl.uniform4fv(uniforms.waves, swell.waves);
    gl.uniform4fv(uniforms.pose, swell.pose);
    gl.uniform4fv(uniforms.camera, swell.camera);
    gl.uniform4fv(uniforms.atmosphere, swell.atmosphere);
    gl.uniform2fv(uniforms.trail, swell.trail);
    gl.uniform1f(uniforms.time, elapsed);

    gl.uniform1i(uniforms.particles, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.uniform1i(uniforms.particles, 1);
    gl.drawArrays(gl.POINTS, 0, PARTICLE_COUNT);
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
    if (
      !image.naturalWidth ||
      !skyImage.naturalWidth ||
      !maskImage.naturalWidth ||
      gl.isContextLost()
    ) {
      return;
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, textures.photo);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, textures.skyPlate);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, skyImage);
    gl.generateMipmap(gl.TEXTURE_2D);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, textures.sailMask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskImage);

    gl.uniform1fv(uniforms.line, blue.line);
    gl.uniform1fv(uniforms.horizon, blue.horizon);
    gl.uniform2fv(uniforms.tips, blue.tips);
    gl.uniform1fv(uniforms.contact, blue.contact);
    gl.uniform4fv(uniforms.sailBox, blue.sailBox);
    gl.uniform2fv(uniforms.shadow, blue.shadow);
    gl.uniform2fv(uniforms.source, blue.source);
    gl.uniform4fv(uniforms.scene, blue.water);
    if (canvas.height) gl.uniform1f(uniforms.height, canvas.height);
    ready = true;
    sync();
  }

  function resize() {
    if (!image.clientWidth || !image.clientHeight) return;
    const scale = Math.min(1, devicePixelRatio * Math.max(image.clientWidth / 1672, image.clientHeight / 941));
    canvas.width = Math.max(1, Math.round(1672 * scale));
    canvas.height = Math.max(1, Math.round(941 * scale));
    if (!gl.isContextLost()) {
      gl.uniform1f(uniforms.height, canvas.height);
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    sync();
  }

  new ResizeObserver(resize).observe(image);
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

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    ready = false;
    sync();
  });
  canvas.addEventListener("webglcontextrestored", () => {
    initGl();
    resize();
    upload();
  });

  image.addEventListener("load", upload);
  skyImage.addEventListener("load", upload);
  maskImage.addEventListener("load", upload);
  upload();
}
