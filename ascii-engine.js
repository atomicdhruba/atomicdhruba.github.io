/**
 * High-Detail WebGL2 Video-to-ASCII Shader Engine
 * Features cover-aligned UVs, multi-tap sub-cell luminance sampling,
 * local unsharp contrast, directional Sobel edge glyph synthesis (-, |, /, \),
 * per-preset tone calibration, poster image fallback, and bleed-free atlas UV clamping.
 */
(function (global) {
  "use strict";

  const CHAR_WIDTH_RATIO = 0.58;
  const MAX_TRAIL_LENGTH = 24;
  const MAX_RIPPLES = 8;
  const EDGE_GLYPHS = ["-", "|", "/", "\\"];

  const ASCII_CHARSETS = {
    detailed: {
      chars:
        " .',:;~-+<>ilI!/\\|()1{}[]rcvunxzjftLCJUYXZO0Qoahkbdpqwm*WMB8&#%$@",
      useEdges: true,
      gamma: 1.40,
      flatFloor: 0.42,
      presetGain: 1.0,
      edgeThreshold: 0.155,
      edgeLift: 0.55,
      dimFloor: 0.24,
    },
    standard: {
      chars: " .:-=+*#%@",
      useEdges: true,
      gamma: 0.96,
      flatFloor: 0.70,
      presetGain: 1.24,
      edgeThreshold: 0.125,
      edgeLift: 0.62,
      dimFloor: 0.34,
    },
    blocks: {
      chars: " ░▒▓█",
      useEdges: false,
      gamma: 0.98,
      flatFloor: 0.72,
      presetGain: 1.18,
      edgeThreshold: 1.0,
      edgeLift: 0.35,
      dimFloor: 0.30,
    },
    binary: {
      chars: " 10",
      useEdges: false,
      gamma: 0.86,
      flatFloor: 0.82,
      presetGain: 1.38,
      edgeThreshold: 1.0,
      edgeLift: 0.50,
      dimFloor: 0.42,
    },
  };

  const VERTEX_SHADER = `#version 300 es
in vec2 a_position;
in vec2 a_texCoord;
out vec2 v_texCoord;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_texCoord = a_texCoord;
}
`;

  const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D u_video;
uniform sampler2D u_asciiAtlas;

uniform vec2 u_gridSize;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;
uniform float u_numDensityChars;
uniform float u_totalAtlasChars;
uniform bool u_useEdgeGlyphs;

uniform float u_gamma;
uniform float u_flatFloor;
uniform float u_presetGain;
uniform float u_edgeThreshold;
uniform float u_edgeLift;
uniform float u_dimFloor;

uniform bool u_colored;
uniform vec3 u_monoColor;
uniform float u_blend;
uniform float u_brightness;

uniform vec2 u_mouse;
uniform vec2 u_trail[24];
uniform int u_trailLength;

uniform vec4 u_ripples[8];
uniform float u_time;
uniform float u_rippleEnabled;
uniform float u_rippleSpeed;

in vec2 v_texCoord;
out vec4 fragColor;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

vec2 toVideoUV(vec2 gridUV) {
  return clamp(u_uvOffset + gridUV * u_uvScale, vec2(0.001), vec2(0.999));
}

void main() {
  vec2 cellCoord = floor(v_texCoord * u_gridSize);
  vec2 cellCenterGrid = (cellCoord + 0.5) / u_gridSize;
  vec2 centerUV = toVideoUV(cellCenterGrid);

  // Tight 4-tap sub-cell average preserves crisp geometry without mipmap mush
  vec2 subStep = (0.28 / u_gridSize) * u_uvScale;
  vec3 cTL = texture(u_video, clamp(centerUV + vec2(-subStep.x, -subStep.y), vec2(0.001), vec2(0.999))).rgb;
  vec3 cTR = texture(u_video, clamp(centerUV + vec2( subStep.x, -subStep.y), vec2(0.001), vec2(0.999))).rgb;
  vec3 cBL = texture(u_video, clamp(centerUV + vec2(-subStep.x,  subStep.y), vec2(0.001), vec2(0.999))).rgb;
  vec3 cBR = texture(u_video, clamp(centerUV + vec2( subStep.x,  subStep.y), vec2(0.001), vec2(0.999))).rgb;
  vec3 videoColor = (cTL + cTR + cBL + cBR) * 0.25;
  float baseLum = luma(videoColor);

  // Sobel-style neighbor gradient for contour detection
  vec2 edgeStep = (0.85 / u_gridSize) * u_uvScale;
  float lL = luma(texture(u_video, clamp(centerUV - vec2(edgeStep.x, 0.0), vec2(0.001), vec2(0.999))).rgb);
  float lR = luma(texture(u_video, clamp(centerUV + vec2(edgeStep.x, 0.0), vec2(0.001), vec2(0.999))).rgb);
  float lU = luma(texture(u_video, clamp(centerUV - vec2(0.0, edgeStep.y), vec2(0.001), vec2(0.999))).rgb);
  float lD = luma(texture(u_video, clamp(centerUV + vec2(0.0, edgeStep.y), vec2(0.001), vec2(0.999))).rgb);
  float gx = lR - lL;
  float gy = lD - lU;
  float edgeMag = length(vec2(gx, gy));

  // Wide neighborhood average separates fine structural detail from flat sky washes
  vec2 wideStep = (2.6 / u_gridSize) * u_uvScale;
  float w1 = luma(texture(u_video, clamp(centerUV + vec2(-wideStep.x, -wideStep.y), vec2(0.001), vec2(0.999))).rgb);
  float w2 = luma(texture(u_video, clamp(centerUV + vec2( wideStep.x, -wideStep.y), vec2(0.001), vec2(0.999))).rgb);
  float w3 = luma(texture(u_video, clamp(centerUV + vec2(-wideStep.x,  wideStep.y), vec2(0.001), vec2(0.999))).rgb);
  float w4 = luma(texture(u_video, clamp(centerUV + vec2( wideStep.x,  wideStep.y), vec2(0.001), vec2(0.999))).rgb);
  float wideLum = (w1 + w2 + w3 + w4) * 0.25;
  float localDetail = baseLum - wideLum;

  // Interactive cursor glow in grid coordinates
  float cursorGlow = 0.0;
  float cursorRadius = 10.5;
  if (u_mouse.x >= 0.0) {
    vec2 mouseCell = floor(u_mouse * u_gridSize);
    float cellDist = length(cellCoord - mouseCell);
    if (cellDist <= cursorRadius) {
      cursorGlow += 1.0 - cellDist / cursorRadius;
    }
  }

  for (int i = 0; i < 12; i++) {
    if (i >= u_trailLength) break;
    vec2 trailPos = u_trail[i];
    if (trailPos.x < 0.0) continue;
    vec2 trailCell = floor(trailPos * u_gridSize);
    float trailDist = length(cellCoord - trailCell);
    float trailRadius = cursorRadius * 0.78;
    if (trailDist <= trailRadius) {
      float fade = 1.0 - float(i) / float(u_trailLength);
      cursorGlow += (1.0 - trailDist / trailRadius) * 0.45 * fade;
    }
  }
  cursorGlow = min(cursorGlow, 1.0);

  // Expanding click ripples
  float rippleGlow = 0.0;
  if (u_rippleEnabled > 0.5) {
    for (int i = 0; i < 8; i++) {
      vec4 ripple = u_ripples[i];
      if (ripple.w < 0.5) continue;
      float age = u_time - ripple.z;
      if (age < 0.0) continue;
      vec2 rippleCell = floor(ripple.xy * u_gridSize);
      float cellDist = length(cellCoord - rippleCell);
      float distFromEdge = max(0.0, cellDist - 4.0);
      float reachTime = distFromEdge / u_rippleSpeed;
      float elapsed = age - reachTime;
      float fadeDuration = 0.55;
      if (elapsed >= 0.0 && elapsed < fadeDuration) {
        float pop = 1.0 - elapsed / fadeDuration;
        rippleGlow += (pop * pop) * 0.52;
      }
    }
    rippleGlow = min(rippleGlow, 1.0);
  }

  // Per-preset tone mapping: keep Detailed serene on flat washes while filling Standard/Blocks/Binary crisply
  float gated = smoothstep(0.035, 0.88, baseLum * u_brightness * u_presetGain);
  float toneBase = pow(max(gated, 0.0001), u_gamma);
  float edgeNorm = clamp(edgeMag * 3.4, 0.0, 1.0);
  float flatMask = smoothstep(0.02, 0.15, edgeMag + abs(localDetail) * 0.65);
  float detailBoost = clamp(edgeMag * (2.3 + u_edgeLift * 0.8) + max(localDetail, 0.0) * 1.45, 0.0, 0.90);
  float compressedTone = toneBase * mix(u_flatFloor, 1.0, flatMask);

  float toneVal = clamp(
    compressedTone + detailBoost + cursorGlow * 0.25 + rippleGlow * 0.30,
    0.0,
    1.0
  );

  // Select glyph index: directional Sobel edge stroke on strong boundaries, else luminance density
  float charIndex = floor(toneVal * (u_numDensityChars - 0.001));
  bool isEdgeStroke = u_useEdgeGlyphs && edgeMag > u_edgeThreshold;
  if (isEdgeStroke) {
    float ax = abs(gx);
    float ay = abs(gy);
    // Edge glyph slots appended at [u_numDensityChars .. u_numDensityChars + 3]
    if (ay > ax * 2.414) {
      charIndex = u_numDensityChars;          // horizontal dash
    } else if (ax > ay * 2.414) {
      charIndex = u_numDensityChars + 1.0;    // vertical bar
    } else if (gx * gy > 0.0) {
      charIndex = u_numDensityChars + 2.0;    // forward slash
    } else {
      charIndex = u_numDensityChars + 3.0;    // backslash
    }
  }

  // Clamp inner cell UV to avoid bilinear neighbor bleed in atlas
  float atlasX = charIndex / u_totalAtlasChars;
  vec2 cellPos = clamp(fract(v_texCoord * u_gridSize), vec2(0.05), vec2(0.95));
  vec2 atlasCoord = vec2(atlasX + cellPos.x / u_totalAtlasChars, cellPos.y);
  float glyphAlpha = texture(u_asciiAtlas, atlasCoord).r;

  float structureIntensity = clamp(toneVal * 0.88 + (isEdgeStroke ? edgeNorm * 0.45 : edgeNorm * 0.25), 0.0, 1.0);
  vec3 inkColor;
  if (u_colored) {
    float maxC = max(videoColor.r, max(videoColor.g, videoColor.b));
    vec3 vivid = mix(vec3(baseLum), videoColor, 1.38);
    float colorGain = mix(max(0.68, u_flatFloor), 1.38, max(flatMask, smoothstep(0.45, 0.85, baseLum)));
    inkColor = clamp(vivid * colorGain + vec3(edgeNorm * 0.16), 0.0, 1.0);
    if (maxC < 0.05) {
      inkColor = u_monoColor * mix(u_dimFloor, 0.70, edgeNorm);
    }
    if (isEdgeStroke) {
      inkColor = mix(inkColor, vec3(0.94, 0.98, 1.0), edgeNorm * 0.35);
    }
  } else {
    vec3 shadowedCyan = u_monoColor * mix(u_dimFloor, 1.08, smoothstep(0.04, 0.58, structureIntensity));
    float iceMix = clamp((toneVal - 0.56) * 1.35 + (isEdgeStroke ? edgeNorm * 0.45 : edgeNorm * 0.18), 0.0, 1.0);
    inkColor = mix(shadowedCyan, vec3(0.92, 0.97, 1.0), iceMix);
  }

  vec3 canvasBg = vec3(0.027, 0.039, 0.059); // #070a0f
  vec3 cellBg = canvasBg + inkColor * (toneVal * 0.022);
  vec3 finalColor = mix(cellBg, inkColor, glyphAlpha);

  finalColor += cursorGlow * u_monoColor * 0.5 * (0.3 + glyphAlpha * 0.7);
  finalColor += rippleGlow * u_monoColor * 0.75 * (0.3 + glyphAlpha * 0.7);

  vec3 blended = mix(finalColor, videoColor, u_blend);
  fragColor = vec4(blended, 1.0);
}
`;

  function compileShader(gl, source, type) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn("ASCII shader compile error:", gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createProgram(gl, vs, fs) {
    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn("ASCII shader link error:", gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }
    return program;
  }

  function createFullscreenQuad(gl, program) {
    const positions = new Float32Array([
      -1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1,
    ]);
    const texCoords = new Float32Array([0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 0]);

    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const texBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, texBuf);
    gl.bufferData(gl.ARRAY_BUFFER, texCoords, gl.STATIC_DRAW);
    const texLoc = gl.getAttribLocation(program, "a_texCoord");
    gl.enableVertexAttribArray(texLoc);
    gl.vertexAttribPointer(texLoc, 2, gl.FLOAT, false, 0, 0);
  }

  function createVideoTexture(gl) {
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  function createAsciiAtlas(gl, chars, cellH) {
    const h = Math.max(28, Math.min(72, Math.round(cellH || 48)));
    const w = Math.max(16, Math.round(h * CHAR_WIDTH_RATIO));
    const canvas = document.createElement("canvas");
    canvas.width = w * chars.length;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#fff";
    ctx.font = `700 ${Math.round(h * 0.80)}px "JetBrains Mono", Consolas, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let i = 0; i < chars.length; i++) {
      ctx.fillText(chars[i], i * w + w / 2, h / 2 + h * 0.03);
    }

    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  class VideoAsciiRenderer {
    constructor(opts) {
      this.video = opts.video;
      this.canvas = opts.canvas;
      this.container = opts.container;
      this.onStats = opts.onStats || null;

      this.charset = opts.charset || "detailed";
      this.colorMode = opts.colorMode || "cyan";
      this.brightness = opts.brightness || 1.05;
      this.blend = opts.blend || 0;
      this.rippleSpeed = opts.rippleSpeed || 64;
      this.reducedMotion = Boolean(opts.reducedMotion);

      this.enabled = false;
      this.inView = true;
      this.rafId = 0;
      this.gl = null;
      this.program = null;
      this.videoTex = null;
      this.atlasTex = null;
      this.locs = null;
      this.grid = { cols: 240, rows: 87 };

      this.posterImg = null;
      this.posterReady = false;

      this.mouse = { x: -1, y: -1 };
      this.trail = [];
      this.ripples = [];
      this.frameCount = 0;
      this.lastFpsMark = performance.now();

      this._boundRender = this._renderLoop.bind(this);
      this._boundInit = () => {
        if (this.enabled) {
          this.resize();
          this.renderOnce();
        }
      };

      this._setupObservers();
    }

    static isSupported() {
      try {
        const c = document.createElement("canvas");
        return Boolean(c.getContext("webgl2"));
      } catch (_err) {
        return false;
      }
    }

    _getTargetCellWidth(containerW) {
      if (containerW < 540) return 4.8;
      if (containerW < 960) return 5.4;
      return 6.0;
    }

    _getActiveSource() {
      if (this.video && this.video.readyState >= 2 && this.video.videoWidth > 0) {
        return {
          el: this.video,
          w: this.video.videoWidth,
          h: this.video.videoHeight,
          isVideo: true,
        };
      }
      if (this.posterReady && this.posterImg && this.posterImg.naturalWidth > 0) {
        return {
          el: this.posterImg,
          w: this.posterImg.naturalWidth,
          h: this.posterImg.naturalHeight,
          isVideo: false,
        };
      }
      return null;
    }

    _computeCoverUV(width, height, srcW, srcH) {
      const canvasAR = width / Math.max(1, height);
      const videoAR = srcW / Math.max(1, srcH);
      const isMobile = width <= 900;
      const xAlign = isMobile ? 0.62 : 0.5;
      const yAlign = 0.15;

      if (canvasAR > videoAR) {
        const sy = videoAR / canvasAR;
        return {
          scaleX: 1.0,
          scaleY: sy,
          offsetX: 0.0,
          offsetY: (1.0 - sy) * yAlign,
        };
      }
      const sx = canvasAR / videoAR;
      return {
        scaleX: sx,
        scaleY: 1.0,
        offsetX: (1.0 - sx) * xAlign,
        offsetY: 0.0,
      };
    }

    _ensureCanvasSize() {
      if (!this.canvas) return { width: 1280, height: 720, dpr: 1, pxW: 1280, pxH: 720 };
      const width = this.container
        ? this.container.clientWidth || window.innerWidth
        : window.innerWidth;
      const height = this.container
        ? this.container.clientHeight || window.innerHeight
        : window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pxW = Math.max(1, Math.round(width * dpr));
      const pxH = Math.max(1, Math.round(height * dpr));
      if (this.canvas.width !== pxW) this.canvas.width = pxW;
      if (this.canvas.height !== pxH) this.canvas.height = pxH;
      return { width, height, dpr, pxW, pxH };
    }

    _initGL() {
      const src = this._getActiveSource();
      if (!src || !this.canvas) return false;
      if (!this.gl) {
        this._ensureCanvasSize();
        this.gl = this.canvas.getContext("webgl2", {
          antialias: false,
          preserveDrawingBuffer: false,
          alpha: false,
        });
        if (!this.gl) return false;

        const vs = compileShader(this.gl, VERTEX_SHADER, this.gl.VERTEX_SHADER);
        const fs = compileShader(this.gl, FRAGMENT_SHADER, this.gl.FRAGMENT_SHADER);
        if (!vs || !fs) return false;

        this.program = createProgram(this.gl, vs, fs);
        if (!this.program) return false;

        this.gl.useProgram(this.program);
        createFullscreenQuad(this.gl, this.program);
        this.videoTex = createVideoTexture(this.gl);

        const g = (name) => this.gl.getUniformLocation(this.program, name);
        this.locs = {
          u_video: g("u_video"),
          u_asciiAtlas: g("u_asciiAtlas"),
          u_gridSize: g("u_gridSize"),
          u_uvScale: g("u_uvScale"),
          u_uvOffset: g("u_uvOffset"),
          u_numDensityChars: g("u_numDensityChars"),
          u_totalAtlasChars: g("u_totalAtlasChars"),
          u_useEdgeGlyphs: g("u_useEdgeGlyphs"),
          u_gamma: g("u_gamma"),
          u_flatFloor: g("u_flatFloor"),
          u_presetGain: g("u_presetGain"),
          u_edgeThreshold: g("u_edgeThreshold"),
          u_edgeLift: g("u_edgeLift"),
          u_dimFloor: g("u_dimFloor"),
          u_colored: g("u_colored"),
          u_monoColor: g("u_monoColor"),
          u_blend: g("u_blend"),
          u_brightness: g("u_brightness"),
          u_mouse: g("u_mouse"),
          u_trailLength: g("u_trailLength"),
          u_trail: Array.from({ length: MAX_TRAIL_LENGTH }, (_, i) =>
            g(`u_trail[${i}]`)
          ),
          u_time: g("u_time"),
          u_rippleEnabled: g("u_rippleEnabled"),
          u_rippleSpeed: g("u_rippleSpeed"),
          u_ripples: Array.from({ length: MAX_RIPPLES }, (_, i) =>
            g(`u_ripples[${i}]`)
          ),
        };
      }

      return this._syncGeometryAndAtlas();
    }

    _syncGeometryAndAtlas() {
      const gl = this.gl;
      const src = this._getActiveSource();
      if (!gl || !this.program || !src) return false;

      const { width, height, dpr, pxW, pxH } = this._ensureCanvasSize();

      const targetCellW = this._getTargetCellWidth(width);
      const cols = Math.max(54, Math.round(width / targetCellW));
      const cellW = width / cols;
      const cellH = cellW / CHAR_WIDTH_RATIO;
      const rows = Math.max(28, Math.round(height / cellH));

      this.grid = { cols, rows };

      const preset = ASCII_CHARSETS[this.charset] || ASCII_CHARSETS.detailed;
      const densityChars = [...preset.chars];
      const atlasChars = preset.useEdges
        ? densityChars.concat(EDGE_GLYPHS)
        : densityChars;

      if (this.atlasTex) gl.deleteTexture(this.atlasTex);
      this.atlasTex = createAsciiAtlas(
        gl,
        atlasChars,
        Math.max(36, Math.round(cellH * dpr * 2.2))
      );

      const uv = this._computeCoverUV(width, height, src.w, src.h);

      gl.useProgram(this.program);
      gl.uniform1i(this.locs.u_video, 0);
      gl.uniform1i(this.locs.u_asciiAtlas, 1);
      gl.uniform2f(this.locs.u_gridSize, cols, rows);
      gl.uniform2f(this.locs.u_uvScale, uv.scaleX, uv.scaleY);
      gl.uniform2f(this.locs.u_uvOffset, uv.offsetX, uv.offsetY);
      gl.uniform1f(this.locs.u_numDensityChars, densityChars.length);
      gl.uniform1f(this.locs.u_totalAtlasChars, atlasChars.length);
      gl.uniform1i(this.locs.u_useEdgeGlyphs, preset.useEdges ? 1 : 0);
      gl.uniform1f(this.locs.u_gamma, preset.gamma);
      gl.uniform1f(this.locs.u_flatFloor, preset.flatFloor);
      gl.uniform1f(this.locs.u_presetGain, preset.presetGain);
      gl.uniform1f(this.locs.u_edgeThreshold, preset.edgeThreshold);
      gl.uniform1f(this.locs.u_edgeLift, preset.edgeLift);
      gl.uniform1f(this.locs.u_dimFloor, preset.dimFloor);
      gl.viewport(0, 0, pxW, pxH);

      if (this.onStats) {
        this.onStats({ fps: 0, cols, rows });
      }
      return true;
    }

    _setupObservers() {
      if (this.video && this.video.poster) {
        this.posterImg = new Image();
        this.posterImg.crossOrigin = "anonymous";
        this.posterImg.onload = () => {
          this.posterReady = true;
          if (this.enabled) {
            this.resize();
            this.renderOnce();
          }
        };
        this.posterImg.src = this.video.poster;
      }

      if (typeof ResizeObserver !== "undefined" && this.container) {
        this._ro = new ResizeObserver(() => {
          if (this.enabled) {
            this.resize();
            this.renderOnce();
          }
        });
        this._ro.observe(this.container);
      }

      if (typeof IntersectionObserver !== "undefined" && this.container) {
        this._io = new IntersectionObserver(
          (entries) => {
            this.inView = entries[0]?.isIntersecting ?? true;
            if (this.enabled && this.inView && !this.reducedMotion && !this.rafId) {
              this.rafId = requestAnimationFrame(this._boundRender);
            }
          },
          { threshold: 0.05 }
        );
        this._io.observe(this.container);
      }

      if (this.video) {
        this.video.addEventListener("loadeddata", this._boundInit);
        this.video.addEventListener("canplay", this._boundInit);
      }
    }

    setCharset(key) {
      if (!ASCII_CHARSETS[key]) return;
      this.charset = key;
      if (this.enabled) {
        if (!this.gl) {
          this._initGL();
        } else {
          this._syncGeometryAndAtlas();
        }
        this.renderOnce();
      }
    }

    setColorMode(mode) {
      this.colorMode = mode === "color" ? "color" : "cyan";
      if (this.enabled) this.renderOnce();
    }

    handlePointerMove(clientX, clientY) {
      if (!this.enabled || !this.container) return;
      const rect = this.container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const pos = {
        x: (clientX - rect.left) / rect.width,
        y: (clientY - rect.top) / rect.height,
      };
      if (this.mouse.x >= 0) {
        this.trail.unshift({ ...this.mouse });
        if (this.trail.length > MAX_TRAIL_LENGTH) this.trail.pop();
      }
      this.mouse = pos;
      if (this.reducedMotion) this.renderOnce();
    }

    handlePointerLeave() {
      this.mouse = { x: -1, y: -1 };
      this.trail = [];
    }

    spawnRipple(clientX, clientY) {
      if (!this.enabled || !this.container) return;
      const rect = this.container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.ripples.unshift({
        x: (clientX - rect.left) / rect.width,
        y: (clientY - rect.top) / rect.height,
        startTime: performance.now() / 1000,
      });
      if (this.ripples.length > MAX_RIPPLES) this.ripples.pop();
      if (this.reducedMotion) this.renderOnce();
    }

    resize() {
      if (!this.gl) return this._initGL();
      return this._syncGeometryAndAtlas();
    }

    enable() {
      if (this.enabled) return true;
      if (!VideoAsciiRenderer.isSupported()) return false;
      this.enabled = true;
      this._ensureCanvasSize();
      if (this._getActiveSource()) {
        this._initGL();
        this.renderOnce();
      }
      if (!this.reducedMotion && !this.rafId) {
        this.rafId = requestAnimationFrame(this._boundRender);
      }
      return true;
    }

    disable() {
      this.enabled = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
    }

    renderOnce() {
      const gl = this.gl;
      const src = this._getActiveSource();
      if (!gl || !this.program || !this.locs || !src) return false;

      gl.useProgram(this.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src.el);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);

      gl.uniform1i(this.locs.u_colored, this.colorMode === "color" ? 1 : 0);
      gl.uniform3f(this.locs.u_monoColor, 0.133, 0.827, 0.933);
      gl.uniform1f(this.locs.u_blend, this.blend / 100);
      gl.uniform1f(this.locs.u_brightness, this.brightness);

      gl.uniform2f(this.locs.u_mouse, this.mouse.x, this.mouse.y);
      gl.uniform1i(this.locs.u_trailLength, this.trail.length);
      for (let i = 0; i < MAX_TRAIL_LENGTH; i++) {
        const loc = this.locs.u_trail[i];
        if (!loc) continue;
        const p = this.trail[i];
        gl.uniform2f(loc, p ? p.x : -1, p ? p.y : -1);
      }

      const nowSec = performance.now() / 1000;
      const maxDist = Math.hypot(this.grid.cols, this.grid.rows);
      const maxLife = maxDist / this.rippleSpeed + 1.0;
      this.ripples = this.ripples.filter((r) => nowSec - r.startTime < maxLife);

      gl.uniform1f(this.locs.u_time, nowSec);
      gl.uniform1f(this.locs.u_rippleEnabled, 1.0);
      gl.uniform1f(this.locs.u_rippleSpeed, this.rippleSpeed);
      for (let i = 0; i < MAX_RIPPLES; i++) {
        const loc = this.locs.u_ripples[i];
        if (!loc) continue;
        const r = this.ripples[i];
        if (r) {
          gl.uniform4f(loc, r.x, r.y, r.startTime, 1.0);
        } else {
          gl.uniform4f(loc, 0, 0, 0, 0.0);
        }
      }

      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return true;
    }

    _renderLoop() {
      this.rafId = 0;
      if (!this.enabled || !this.inView || document.hidden) return;
      if (!this.gl && this._getActiveSource()) {
        this._initGL();
      }
      const rendered = this.renderOnce();

      if (rendered) {
        this.frameCount++;
        const now = performance.now();
        if (now - this.lastFpsMark >= 1000) {
          if (this.onStats) {
            this.onStats({
              fps: this.frameCount,
              cols: this.grid.cols,
              rows: this.grid.rows,
            });
          }
          this.frameCount = 0;
          this.lastFpsMark = now;
        }
      }

      if (!this.reducedMotion) {
        this.rafId = requestAnimationFrame(this._boundRender);
      }
    }
  }

  global.VideoAsciiRenderer = VideoAsciiRenderer;
})(window);
