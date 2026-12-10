import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(__dirname, 'output');
const TMP_ROOT = path.join(__dirname, '.tmp');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

function resolveBinary(cmdName, fallbackPath) {
  const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmdName], { encoding: 'utf8' });
  if (probe.status === 0 && probe.stdout.trim()) {
    return probe.stdout.trim().split(/\r?\n/)[0].trim();
  }
  if (fallbackPath && fs.existsSync(fallbackPath)) return fallbackPath;
  throw new Error(`Required binary not found: ${cmdName}`);
}

const FFMPEG_BIN = resolveBinary('ffmpeg', ffmpegStatic);
const FFPROBE_BIN = resolveBinary('ffprobe', ffprobeStatic?.path);

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const resolvedRoot = path.resolve(rootDir);
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(resolvedRoot, rel);
      if (!fullPath.startsWith(resolvedRoot)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      fs.readFile(fullPath, (err, data) => {
        if (err) {
          res.writeHead(404);
          return res.end('Not Found');
        }
        const ext = path.extname(fullPath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, url: `http://127.0.0.1:${addr.port}/index.html` });
    });
  });
}

function runCmd(bin, args, label, opts = {}) {
  const res = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (res.status !== 0) {
    throw new Error(`${label} failed (exit ${res.status}):\n${res.stderr || res.stdout}`);
  }
  return res;
}

function fmtAssTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s - h * 3600 - m * 60;
  let whole = Math.floor(rem);
  let cs = Math.round((rem - whole) * 100);
  if (cs >= 100) { whole += 1; cs = 0; }
  return `${h}:${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escAssText(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝')
    .replace(/\r?\n/g, '\\N');
}

function overlapsIntervals(tMid, intervals) {
  return intervals.some(([a, b]) => tMid >= a && tMid <= b);
}

function buildAssSubtitles(cues, modeAIntervals, target) {
  const isDouyin = target === 'douyin';
  const resX = isDouyin ? 1080 : 1920;
  const resY = isDouyin ? 1920 : 1080;
  const fs = isDouyin ? 39 : 32;

  // Strict 1st-person protagonist inner monologue styles (no omniscient off-screen narrator styles)
  // BGR hex colors (&HAABBGGRR): warm amber-ivory #FFF3D6 -> &H00D6F3FF, dark outline #11100E -> &H0E0E1011
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${resX}`,
    `PlayResY: ${resY}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    isDouyin
      ? [
          `Style: ThoughtDesk,Microsoft YaHei,${fs},&H00D6F3FF,&H000000FF,&H0E0E1011,&H80000000,-1,0,0,0,100,100,0.6,0,1,3.2,1.8,2,54,54,978,1`,
          `Style: ThoughtStage,Microsoft YaHei,${fs},&H00D6F3FF,&H000000FF,&H0E0E1011,&H80000000,-1,0,0,0,100,100,0.6,0,1,3.2,1.8,2,54,54,275,1`
        ].join('\n')
      : [
          `Style: ThoughtDesk,Microsoft YaHei,${fs},&H00D6F3FF,&H000000FF,&H0E0E1011,&H80000000,-1,0,0,0,100,100,0.5,0,1,2.8,1.6,2,536,64,46,1`,
          `Style: ThoughtStage,Microsoft YaHei,${fs},&H00D6F3FF,&H000000FF,&H0E0E1011,&H80000000,-1,0,0,0,100,100,0.5,0,1,2.8,1.6,2,120,120,52,1`
        ].join('\n'),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ].join('\n');

  const events = cues.map(c => {
    const mid = (c.startSec + c.endSec) / 2;
    const inDesk = overlapsIntervals(mid, modeAIntervals);
    const style = inDesk ? 'ThoughtDesk' : 'ThoughtStage';
    const raw = c.text.trim();
    const formatted = raw.startsWith('「') ? escAssText(raw) : `「${escAssText(raw)}」`;
    return `Dialogue: 0,${fmtAssTime(c.startSec)},${fmtAssTime(c.endSec)},${style},,0,0,0,,{\\fad(160,210)}${formatted}`;
  });

  return header + '\n' + events.join('\n') + '\n';
}

/**
 * Injected via page.addInitScript (NEVER touches index.html on disk):
 * 1) Dual-bus internal audio recorder (WebAudio + HTMLAudioElement -> MediaRecorder Opus 192kbps)
 * 2) Humanized 2008 XP cursor overlay (arrow.png / link.png) synced with real pointermove/mousedown
 */
function initRecorderHooks(resetStorage) {
  if (resetStorage) {
    try {
      if (!sessionStorage.getItem('__rec_cleared__')) {
        localStorage.clear();
        sessionStorage.setItem('__rec_cleared__', '1');
      }
    } catch (_) {}
  }

  // ---------------- Layer A: Dual-Bus Internal Audio Capture ----------------
  const OrigAC = window.AudioContext || window.webkitAudioContext;
  const origConnect = AudioNode.prototype.connect;
  const origPlay = HTMLMediaElement.prototype.play;

  let masterCtx = null;
  let masterBus = null;
  let recDest = null;
  let mediaRecorder = null;
  let audioStartEpochMs = 0;
  let audioStopEpochMs = 0;
  let stopPromise = null;

  const tappedNodes = new WeakSet();
  const tappedMedia = new WeakSet();
  const activeMediaHold = new Set();
  const stats = { webAudioTaps: 0, htmlAudioTaps: 0, playedUrls: [] };

  function ensureMasterCtx() {
    if (masterCtx) return masterCtx;
    masterCtx = new OrigAC();
    masterBus = masterCtx.createGain();
    masterBus.gain.value = 1.0;
    recDest = masterCtx.createMediaStreamDestination();
    origConnect.call(masterBus, recDest);

    // -96 dB keep-alive carrier so Opus MediaRecorder maintains exact wall-clock duration across silent holds
    try {
      const keepOsc = masterCtx.createOscillator();
      const keepGain = masterCtx.createGain();
      keepOsc.frequency.value = 2;
      keepGain.gain.value = 0.000015;
      origConnect.call(keepOsc, keepGain);
      origConnect.call(keepGain, masterBus);
      keepOsc.start();
    } catch (_) {}

    const origClose = masterCtx.close.bind(masterCtx);
    masterCtx.__realClose = origClose;
    masterCtx.close = () => Promise.resolve();
    return masterCtx;
  }

  function PatchedAudioContext() {
    return ensureMasterCtx();
  }
  PatchedAudioContext.prototype = OrigAC.prototype;
  try {
    window.AudioContext = PatchedAudioContext;
    if (window.webkitAudioContext) window.webkitAudioContext = PatchedAudioContext;
  } catch (_) {}

  AudioNode.prototype.connect = function patchedConnect(dest, ...rest) {
    const ret = origConnect.apply(this, [dest, ...rest]);
    try {
      if (masterCtx && masterBus && dest === masterCtx.destination && this !== masterBus && !tappedNodes.has(this)) {
        tappedNodes.add(this);
        origConnect.call(this, masterBus);
        stats.webAudioTaps++;
      }
    } catch (_) {}
    return ret;
  };

  HTMLMediaElement.prototype.play = function patchedPlay(...args) {
    try {
      const ctx = ensureMasterCtx();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      if (!tappedMedia.has(this)) {
        tappedMedia.add(this);
        try {
          const src = ctx.createMediaElementSource(this);
          origConnect.call(src, ctx.destination);
          origConnect.call(src, masterBus);
          stats.htmlAudioTaps++;
          stats.playedUrls.push(this.currentSrc || this.src || 'inline');
          const holder = { el: this, src };
          activeMediaHold.add(holder);
          const release = () => {
            if (!activeMediaHold.has(holder)) return;
            activeMediaHold.delete(holder);
            try { src.disconnect(); } catch (_) {}
          };
          this.addEventListener('ended', release, { once: true });
          this.addEventListener('error', release, { once: true });
          setTimeout(release, 12000);
        } catch (_) {}
      }
    } catch (_) {}
    return origPlay.apply(this, args);
  };

  async function blobToBase64(blob) {
    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  const chunkQueue = [];
  let flushing = false;
  async function flushQueue() {
    if (flushing) return;
    flushing = true;
    try {
      while (chunkQueue.length) {
        const blob = chunkQueue.shift();
        const b64 = await blobToBase64(blob);
        if (typeof window.__recPushAudioChunk === 'function') {
          await window.__recPushAudioChunk(b64);
        }
      }
    } finally {
      flushing = false;
    }
  }

  // Track live UI mode ('A' = XP desktop + active #whitebox split; 'B' = full-stage cinematic master + 2x focus lens)
  const layoutTransitions = [];
  let lastLayoutMode = null;
  let layoutRaf = 0;
  function sampleLayoutMode() {
    try {
      const wb = document.querySelector('[data-id="whitebox"]');
      const view = window.Game?.OSState?.state?.view || 'screen';
      const modalBlocking = !!document.querySelector('#welcome:not(.gone), #intro-curtain.show, #midnight-interlude.show, #shutdown.show, #cg-modal.show, #ending-screen.show');
      const isDesktopChat = view === 'screen' && !!wb && !wb.classList.contains('tui-hidden') && !wb.classList.contains('minimized') && !modalBlocking;
      const mode = isDesktopChat ? 'A' : 'B';
      if (mode !== lastLayoutMode) {
        lastLayoutMode = mode;
        layoutTransitions.push({ mode, epochMs: Date.now() });
      }
    } catch (_) {}
    layoutRaf = requestAnimationFrame(sampleLayoutMode);
  }

  window.__REC_AUDIO__ = {
    async start() {
      const ctx = ensureMasterCtx();
      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch (_) {}
      }
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      mediaRecorder = new MediaRecorder(recDest.stream, {
        mimeType: mime,
        audioBitsPerSecond: 192000
      });
      mediaRecorder.ondataavailable = ev => {
        if (ev.data && ev.data.size > 0) {
          chunkQueue.push(ev.data);
          flushQueue();
        }
      };
      stopPromise = new Promise(resolve => {
        mediaRecorder.onstop = async () => {
          audioStopEpochMs = Date.now();
          await flushQueue();
          // Extra drain tick for final ondataavailable chunk
          await new Promise(r => setTimeout(r, 80));
          await flushQueue();
          resolve();
        };
      });
      audioStartEpochMs = Date.now();
      lastLayoutMode = null;
      layoutTransitions.length = 0;
      sampleLayoutMode();
      mediaRecorder.start(250);
      return { audioStartEpochMs, mime, state: ctx.state };
    },
    async stop() {
      if (layoutRaf) { cancelAnimationFrame(layoutRaf); layoutRaf = 0; }
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
        await stopPromise;
      }
      return { audioStartEpochMs, audioStopEpochMs, stats, layoutTransitions: layoutTransitions.slice() };
    },
    getStats() {
      return { audioStartEpochMs, state: masterCtx ? masterCtx.state : 'none', stats };
    }
  };

  // ---------------- Layer B: Humanized XP Cursor Overlay ----------------
  let curEl = null;
  let curX = 960;
  let curY = 540;
  let curMode = 'arrow';
  let curDown = false;
  let curLocked = false;

  const POINTER_SEL = 'button, a, .chip, .dicon, .tile, .tc-line, .tb-vbtn, #start-btn, [data-sm], [data-sd], #tray-net, [data-c], .wb-ib, .xp-btn, .pbtn, .cnt-insp-btn, .tc-head';

  function ensureCursorEl() {
    if (curEl && curEl.isConnected) return curEl;
    if (!document.body) return null;
    curEl = document.createElement('img');
    curEl.id = '__rec_cursor';
    curEl.src = './assets/cursors/arrow.png';
    curEl.alt = '';
    curEl.draggable = false;
    Object.assign(curEl.style, {
      position: 'fixed',
      left: '0px',
      top: '0px',
      width: '32px',
      height: '32px',
      zIndex: '2147483647',
      pointerEvents: 'none',
      imageRendering: 'pixelated',
      willChange: 'transform',
      transformOrigin: '11px 12px',
      filter: 'drop-shadow(1px 2px 1.5px rgba(0,0,0,0.42))',
      opacity: '1'
    });
    document.body.appendChild(curEl);
    renderCursor();
    return curEl;
  }

  function detectPointerMode(x, y) {
    try {
      const pr = window.Game && window.Game.PixelRenderer;
      if (pr && pr.hovered) return 'link';
      const el = document.elementFromPoint(x, y);
      if (el && el.closest && el.closest(POINTER_SEL)) return 'link';
    } catch (_) {}
    return 'arrow';
  }

  function renderCursor() {
    const el = ensureCursorEl();
    if (!el) return;
    const mode = detectPointerMode(curX, curY);
    if (mode !== curMode) {
      curMode = mode;
      el.src = mode === 'link' ? './assets/cursors/link.png' : './assets/cursors/arrow.png';
    }
    const hx = curMode === 'link' ? 10 : 11;
    const hy = curMode === 'link' ? 10 : 12;
    const sc = curDown ? 0.9 : 1.0;
    el.style.transform = `translate3d(${Math.round(curX - hx)}px, ${Math.round(curY - hy)}px, 0) scale(${sc})`;
  }

  window.addEventListener('DOMContentLoaded', () => {
    ensureCursorEl();
    // Hide native cursor globally so only the crisp recorded XP sprite shows
    const st = document.createElement('style');
    st.textContent = 'html, body, * { cursor: none !important; }';
    document.head.appendChild(st);
  });

  window.addEventListener('pointermove', e => {
    if (curLocked) return;
    curX = e.clientX;
    curY = e.clientY;
    renderCursor();
  }, { capture: true, passive: true });

  window.addEventListener('pointerdown', e => {
    curDown = true;
    if (!curLocked) { curX = e.clientX; curY = e.clientY; }
    renderCursor();
  }, { capture: true, passive: true });

  window.addEventListener('pointerup', () => {
    curDown = false;
    renderCursor();
  }, { capture: true, passive: true });

  window.__REC_CURSOR__ = {
    getPos: () => ({ x: curX, y: curY }),
    setPos: (x, y) => { curX = x; curY = y; renderCursor(); },
    setLocked: on => { curLocked = !!on; },
    setVisible: on => { const el = ensureCursorEl(); if (el) el.style.opacity = on ? '1' : '0'; },
    refresh: () => renderCursor()
  };
}

class EpisodeDirector {
  constructor(page, config) {
    this.page = page;
    this.config = config;
    this.curX = 960;
    this.curY = 540;
    this.stepLog = [];
    this.subtitleCues = [];
  }

  log(msg) {
    const ts = new Date().toISOString().slice(11, 19);
    console.log(`[${ts}] ${msg}`);
    this.stepLog.push({ ts, msg });
  }

  async moveCursorTo(tx, ty, durationMs = 780) {
    const sx = this.curX;
    const sy = this.curY;
    const dx = tx - sx;
    const dy = ty - sy;
    const dist = Math.hypot(dx, dy);
    if (dist < 2 || durationMs <= 20) {
      this.curX = tx;
      this.curY = ty;
      await this.page.mouse.move(tx, ty);
      await this.page.evaluate(({ x, y }) => window.__REC_CURSOR__?.setPos(x, y), { x: tx, y: ty });
      return;
    }

    // Cubic Bezier control points with gentle human-like arc
    const nx = -dy / dist;
    const ny = dx / dist;
    const arc = Math.min(58, Math.max(12, dist * 0.14)) * (dx >= 0 ? -1 : 1);
    const c1x = sx + dx * 0.30 + nx * arc * 0.75;
    const c1y = sy + dy * 0.30 + ny * arc * 0.75;
    const c2x = sx + dx * 0.72 + nx * arc * 0.35;
    const c2y = sy + dy * 0.72 + ny * arc * 0.35;

    const steps = Math.max(10, Math.min(90, Math.round(durationMs / 16)));
    const stepDelay = durationMs / steps;

    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      // Smooth ease-in-out cubic
      const t = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      const mt = 1 - t;
      const x = mt * mt * mt * sx + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * tx;
      const y = mt * mt * mt * sy + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * ty;
      await this.page.mouse.move(x, y);
      if (i < steps) await sleep(stepDelay);
    }
    this.curX = tx;
    this.curY = ty;
    // Extra refresh so PixelRenderer hovered state updates cursor icon
    await this.page.evaluate(({ x, y }) => {
      window.__REC_CURSOR__?.setPos(x, y);
      window.__REC_CURSOR__?.refresh();
    }, { x: tx, y: ty });
  }

  async resolveElementPoint(selector, { textContains = null, nth = 0, timeoutMs = 15000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const pt = await this.page.evaluate(({ selector, textContains, nth }) => {
        const list = Array.from(document.querySelectorAll(selector)).filter(el => {
          const r = el.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) return false;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return false;
          if (textContains && !(el.textContent || '').includes(textContains)) return false;
          return true;
        });
        const el = list[nth] || list[0];
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, text: (el.textContent || '').trim().slice(0, 60) };
      }, { selector, textContains, nth });
      if (pt) return pt;
      await sleep(100);
    }
    throw new Error(`Timed out waiting for visible selector "${selector}"${textContains ? ` containing "${textContains}"` : ''}`);
  }

  async clickSelector(selector, { textContains = null, nth = 0, moveMs = 760, dwellMs = 350, afterMs = 300, dblclick = false, timeoutMs = 15000 } = {}) {
    const pt = await this.resolveElementPoint(selector, { textContains, nth, timeoutMs });
    await this.moveCursorTo(pt.x, pt.y, moveMs);
    if (dwellMs > 0) await sleep(dwellMs);
    // Re-read rect right before click in case layout shifted slightly
    const ptNow = await this.resolveElementPoint(selector, { textContains, nth, timeoutMs: 2000 }).catch(() => pt);
    if (Math.hypot(ptNow.x - pt.x, ptNow.y - pt.y) > 4) {
      await this.moveCursorTo(ptNow.x, ptNow.y, 120);
    }
    if (dblclick) {
      await this.page.mouse.dblclick(this.curX, this.curY, { delay: 45 });
    } else {
      await this.page.mouse.click(this.curX, this.curY, { delay: 55 });
    }
    if (afterMs > 0) await sleep(afterMs);
    return ptNow;
  }

  async clickPixelHotspot(id, dwellMs = 1200, moveMs = 860, afterMs = 600) {
    const deadline = Date.now() + 12000;
    let pt = null;
    while (Date.now() < deadline) {
      pt = await this.page.evaluate(targetId => {
        const pr = window.Game && window.Game.PixelRenderer;
        const cv = document.querySelector('#main-px-cv');
        if (!pr || !cv) return null;
        if (pr.renderNow) pr.renderNow();
        const hs = (pr.hotspots || []).find(h => h.id === targetId);
        if (!hs) return null;
        const r = cv.getBoundingClientRect();
        if (!r.width || !r.height) return null;
        const px = hs.x + (hs.w || 16) / 2;
        const py = hs.y + (hs.h || 16) / 2;
        return {
          x: r.left + (px * r.width) / pr.W,
          y: r.top + (py * r.height) / pr.H,
          label: hs.label || targetId
        };
      }, id);
      if (pt) break;
      await sleep(120);
    }
    if (!pt) throw new Error(`PixelRenderer hotspot not found: ${id}`);

    await this.moveCursorTo(pt.x, pt.y, moveMs);
    // Nudge 1px to guarantee PixelRenderer hovered outline (#F28D63) + tooltip render
    await this.page.mouse.move(pt.x + 1, pt.y);
    await this.page.mouse.move(pt.x, pt.y);
    await this.page.evaluate(() => window.__REC_CURSOR__?.refresh());
    if (dwellMs > 0) await sleep(dwellMs);
    await this.page.mouse.click(pt.x, pt.y, { delay: 65 });
    if (afterMs > 0) await sleep(afterMs);
    return pt;
  }

  async waitWhiteboxIdle(extraMs = 850, timeoutMs = 45000) {
    const deadline = Date.now() + timeoutMs;
    let stableCount = 0;
    while (Date.now() < deadline) {
      const idle = await this.page.evaluate(() => {
        if (!window.Game || !window.Game.WhiteboxEngine) return false;
        if (window.Game.WhiteboxEngine.busy) return false;
        if (document.querySelector('.m-ai.typing, .thinking')) return false;
        return true;
      });
      if (idle) {
        stableCount++;
        if (stableCount >= 3) break;
      } else {
        stableCount = 0;
      }
      await sleep(140);
    }
    if (stableCount < 3) throw new Error('waitWhiteboxIdle timed out');
    if (extraMs > 0) await sleep(extraMs);
  }

  recordStepMonologue(step, stepStartEpochSec, stepEndEpochSec) {
    if (!step.monologue) return;
    const items = Array.isArray(step.monologue)
      ? step.monologue
      : (typeof step.monologue === 'string' ? [{ text: step.monologue }] : [step.monologue]);
    const stepDur = Math.max(0.4, stepEndEpochSec - stepStartEpochSec);
    for (const item of items) {
      const entry = typeof item === 'string' ? { text: item } : item;
      if (!entry || !entry.text) continue;
      const offSec = Number(entry.offsetMs ?? 160) / 1000;
      const startEpoch = stepStartEpochSec + offSec;
      const autoDur = Math.max(2.1, Math.min(5.2, entry.text.length * 0.165 + 1.05));
      const durSec = entry.durMs ? Number(entry.durMs) / 1000 : Math.min(autoDur, Math.max(1.8, stepDur - offSec + 0.35));
      this.subtitleCues.push({
        startEpoch,
        endEpoch: startEpoch + durSec,
        text: entry.text,
        style: entry.style || 'thought'
      });
    }
  }

  async runStep(step, idx) {
    const tag = `[Step ${idx + 1}/${this.config.steps.length}] ${step.note || step.action}`;
    this.log(tag);
    const stepStartEpochSec = Date.now() / 1000;

    switch (step.action) {
      case 'sleep': {
        await sleep(step.ms || 500);
        break;
      }

      case 'welcome_and_curtain': {
        const welcomeMs = step.welcomeMs ?? 520;
        const curtainMs = step.curtainMs ?? 2480;
        await this.moveCursorTo(960, 540, 260);
        await sleep(welcomeMs);
        const clickedWelcome = await this.page.evaluate(() => {
          const w = document.querySelector('#welcome');
          if (w && !w.classList.contains('gone')) { w.click(); return true; }
          return false;
        });
        this.log(`  welcome clicked=${clickedWelcome}`);

        // Wait for #intro-curtain.show
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          const shown = await this.page.evaluate(() => !!document.querySelector('#intro-curtain.show'));
          if (shown) break;
          await sleep(60);
        }
        await sleep(curtainMs);
        const skippedCurtain = await this.page.evaluate(() => {
          const ic = document.querySelector('#intro-curtain');
          if (ic && ic.classList.contains('show') && !ic.classList.contains('gone')) {
            ic.click();
            return true;
          }
          return false;
        });
        this.log(`  intro-curtain skipped=${skippedCurtain}`);
        await sleep(step.afterMs ?? 600);
        break;
      }

      case 'click_pixel_hotspot': {
        await this.clickPixelHotspot(step.id, step.dwellMs ?? 1200, step.moveMs ?? 880, step.afterMs ?? 600);
        break;
      }

      case 'move_to': {
        const pt = step.selector
          ? await this.resolveElementPoint(step.selector, { textContains: step.textContains, nth: step.nth || 0 })
          : { x: step.x, y: step.y };
        await this.moveCursorTo(pt.x, pt.y, step.ms ?? 760);
        if (step.dwellMs) await sleep(step.dwellMs);
        break;
      }

      case 'click': {
        await this.clickSelector(step.selector, {
          textContains: step.textContains || null,
          nth: step.nth || 0,
          moveMs: step.moveMs ?? 780,
          dwellMs: step.dwellMs ?? 380,
          afterMs: step.afterMs ?? 350,
          dblclick: !!step.dblclick,
          timeoutMs: step.timeoutMs ?? 15000
        });
        break;
      }

      case 'wait_day0_awaken': {
        // Lock cursor completely still during the entire breaking-the-wall spectacle
        await this.page.evaluate(() => window.__REC_CURSOR__?.setLocked(true));
        try {
          const deadline = Date.now() + (step.timeoutMs ?? 45000);
          while (Date.now() < deadline) {
            const ready = await this.page.evaluate(() => {
              const wb = document.querySelector('[data-id="whitebox"]');
              const visible = !!(wb && !wb.classList.contains('tui-hidden'));
              const hasChip = !!document.querySelector('[data-id="whitebox"] .chips .chip');
              const idle = !!(window.Game && !window.Game.WhiteboxEngine.busy && !document.querySelector('.m-ai.typing, .thinking'));
              return visible && hasChip && idle;
            });
            if (ready) break;
            await sleep(160);
          }
          await this.waitWhiteboxIdle(step.extraMs ?? 1800, 30000);
        } finally {
          await this.page.evaluate(() => window.__REC_CURSOR__?.setLocked(false));
        }
        break;
      }

      case 'wait_whitebox_idle': {
        await this.waitWhiteboxIdle(step.extraMs ?? 850, step.timeoutMs ?? 45000);
        break;
      }

      case 'click_chip': {
        const deadline = Date.now() + 18000;
        let pt = null;
        while (Date.now() < deadline) {
          pt = await this.page.evaluate(({ matchText, index }) => {
            const chips = Array.from(document.querySelectorAll('[data-id="whitebox"] .chips .chip:not(:disabled)'));
            let target = null;
            if (matchText) target = chips.find(c => (c.textContent || '').includes(matchText));
            else target = chips[index ?? 0];
            if (!target) return null;
            target.scrollIntoView({ block: 'nearest' });
            const r = target.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) return null;
            return { x: r.left + Math.min(r.width * 0.45, 160), y: r.top + r.height / 2, label: target.textContent.trim() };
          }, { matchText: step.matchText || null, index: step.index ?? 0 });
          if (pt) break;
          await sleep(120);
        }
        if (!pt) throw new Error(`Chip not found: matchText=${step.matchText} index=${step.index}`);
        this.log(`  chip -> "${pt.label.slice(0, 36)}"`);
        await this.moveCursorTo(pt.x, pt.y, step.moveMs ?? 780);
        await sleep(step.dwellMs ?? 520);
        await this.page.mouse.click(this.curX, this.curY, { delay: 55 });
        await sleep(220);
        if (step.waitIdle !== false) {
          await this.waitWhiteboxIdle(step.afterIdleMs ?? 1100, 45000);
        }
        break;
      }

      case 'scroll_and_click_tool_line': {
        const cardIndex = step.cardIndex ?? 0;
        const lineNth = step.lineNth ?? 2;
        // Smooth scroll .wb-log so target .tc-line lands ~70% down .wb-log (visible in both 16:9 and 9:16 bottom pane)
        const targetScroll = await this.page.evaluate(({ cardIndex, lineNth }) => {
          const log = document.querySelector('[data-id="whitebox"] .wb-log');
          const cards = document.querySelectorAll('[data-id="whitebox"] .wb-log .tool-card');
          const card = cards[cardIndex];
          if (!log || !card) return null;
          if (!card.classList.contains('open')) card.classList.add('open');
          const row = card.querySelector(`.tc-line:nth-child(${lineNth})`);
          if (!row) return null;
          const logRect = log.getBoundingClientRect();
          const rowRect = row.getBoundingClientRect();
          const rowTopInLog = rowRect.top - logRect.top + log.scrollTop;
          const desiredScroll = Math.max(0, Math.round(rowTopInLog - log.clientHeight * 0.76));
          return { start: log.scrollTop, end: desiredScroll };
        }, { cardIndex, lineNth });
        if (!targetScroll) throw new Error(`Tool line not found: cardIndex=${cardIndex}, lineNth=${lineNth}`);

        const scrollSteps = 22;
        for (let i = 1; i <= scrollSteps; i++) {
          const t = i / scrollSteps;
          const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
          const pos = targetScroll.start + (targetScroll.end - targetScroll.start) * ease;
          await this.page.evaluate(y => {
            const log = document.querySelector('[data-id="whitebox"] .wb-log');
            if (log) log.scrollTop = y;
          }, pos);
          await sleep(24);
        }
        await sleep(260);

        const pt = await this.page.evaluate(({ cardIndex, lineNth }) => {
          const card = document.querySelectorAll('[data-id="whitebox"] .wb-log .tool-card')[cardIndex];
          const row = card?.querySelector(`.tc-line:nth-child(${lineNth})`);
          if (!row) return null;
          const r = row.getBoundingClientRect();
          return { x: r.left + r.width * 0.48, y: r.top + r.height / 2, text: row.textContent.trim().slice(0, 60) };
        }, { cardIndex, lineNth });
        if (!pt) throw new Error('Tool line rect vanished after scroll');
        this.log(`  tool-line -> "${pt.text}"`);
        await this.moveCursorTo(pt.x, pt.y, step.moveMs ?? 820);
        await sleep(step.dwellMs ?? 2400);
        await this.page.mouse.click(this.curX, this.curY, { delay: 55 });
        await sleep(240);
        if (step.waitIdle !== false) {
          await this.waitWhiteboxIdle(step.afterIdleMs ?? 1200, 45000);
        }
        break;
      }

      case 'wait_midnight_and_day': {
        const targetDay = step.targetDay || 'day1';
        // Wait for #midnight-interlude.show to appear
        const tAppear = Date.now() + 8000;
        let sawInterlude = false;
        while (Date.now() < tAppear) {
          sawInterlude = await this.page.evaluate(() => !!document.querySelector('#midnight-interlude.show'));
          if (sawInterlude) break;
          await sleep(50);
        }
        this.log(`  midnight-interlude appeared=${sawInterlude} (holding unskipped full 3.3s)`);
        // Park cursor off-center without clicking so interlude plays unskipped for full 3.3s
        const tDone = Date.now() + 12000;
        while (Date.now() < tDone) {
          const done = await this.page.evaluate(td => {
            const ov = document.querySelector('#midnight-interlude');
            const ovClosed = !ov || !ov.classList.contains('show');
            const curDay = window.Game?.OSState?.state?.day;
            return ovClosed && curDay === td;
          }, targetDay);
          if (done) break;
          await sleep(100);
        }
        await sleep(step.afterMs ?? 2400);
        break;
      }

      default:
        throw new Error(`Unknown storyboard action: ${step.action}`);
    }

    const stepEndEpochSec = Date.now() / 1000;
    this.recordStepMonologue(step, stepStartEpochSec, stepEndEpochSec);
  }
}

async function launchBrowser() {
  const args = [
    '--autoplay-policy=no-user-gesture-required',
    '--window-size=1920,1080',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows'
  ];
  try {
    return await chromium.launch({ channel: 'chrome', headless: true, args });
  } catch (err) {
    console.warn('Chrome channel unavailable, falling back to bundled Chromium:', err.message);
    return await chromium.launch({ headless: true, args });
  }
}

async function main() {
  const rawArgs = process.argv.slice(2);
  let cliBgmPath = null;
  const posArgs = [];
  for (let i = 0; i < rawArgs.length; i++) {
    if (rawArgs[i] === '--bgm' && rawArgs[i + 1]) {
      cliBgmPath = rawArgs[++i];
    } else if (rawArgs[i].startsWith('--bgm=')) {
      cliBgmPath = rawArgs[i].slice(6);
    } else {
      posArgs.push(rawArgs[i]);
    }
  }
  const epArg = posArgs[0] || path.join(__dirname, 'episodes', 'ep01_day0.json');
  const epPath = path.resolve(process.cwd(), epArg);
  const config = JSON.parse(fs.readFileSync(epPath, 'utf8'));
  const epId = config.id || path.basename(epPath, '.json');

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const workDir = path.join(TMP_ROOT, epId);
  const framesDir = path.join(workDir, 'frames');
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const rawAudioPath = path.join(workDir, 'raw_audio.webm');
  const audioStream = fs.createWriteStream(rawAudioPath);

  console.log(`=== Shooting Episode: ${epId} (${config.title || ''}) ===`);
  console.log(`FFmpeg:  ${FFMPEG_BIN}`);
  console.log(`FFprobe: ${FFPROBE_BIN}`);

  const { server, url } = await startStaticServer(PROJECT_ROOT);
  console.log(`Static server listening at ${url}`);

  const browser = await launchBrowser();
  const runtimeErrors = [];
  const frames = [];
  let frameSeq = 0;
  let screencastActive = false;
  let audioMeta = null;
  let shootStartEpochSec = 0;
  let shootEndEpochSec = 0;

  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1
    });
    const page = await context.newPage();

    page.on('pageerror', err => {
      runtimeErrors.push({ kind: 'pageerror', text: String(err?.stack || err) });
    });
    page.on('console', msg => {
      if (msg.type() === 'error') {
        runtimeErrors.push({ kind: 'console.error', text: msg.text() });
      }
    });

    await page.exposeFunction('__recPushAudioChunk', b64 => {
      audioStream.write(Buffer.from(b64, 'base64'));
    });

    await page.addInitScript(initRecorderHooks, config.resetStorage !== false);

    // Attach CDP screencast (quality 92 JPEG with exact wall-clock timestamps)
    const cdp = await context.newCDPSession(page);
    cdp.on('Page.screencastFrame', async params => {
      try {
        await cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId });
      } catch (_) {}
      if (!screencastActive) return;
      const ts = params.metadata?.timestamp || (Date.now() / 1000);
      const name = `f_${String(++frameSeq).padStart(6, '0')}.jpg`;
      fs.writeFileSync(path.join(framesDir, name), Buffer.from(params.data, 'base64'));
      frames.push({ name, ts });
    });

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.Game && !!window.__REC_AUDIO__, { timeout: 15000 });

    // Start internal audio recording & boot Ambience on frame 1 (without dismissing #welcome prematurely)
    const audioStartInfo = await page.evaluate(async () => {
      const info = await window.__REC_AUDIO__.start();
      if (window.Game && window.Game.Ambience && window.Game.Ambience.boot) {
        window.Game.Ambience.boot();
      }
      window.__REC_CURSOR__?.setPos(960, 540);
      return info;
    });
    console.log('Audio recording started:', JSON.stringify(audioStartInfo));

    screencastActive = true;
    shootStartEpochSec = Date.now() / 1000;
    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 92,
      maxWidth: 1920,
      maxHeight: 1080,
      everyNthFrame: 1
    });

    // Wait briefly for first frame to land
    await sleep(120);

    // Run storyboard steps
    const director = new EpisodeDirector(page, config);
    for (let i = 0; i < config.steps.length; i++) {
      await director.runStep(config.steps[i], i);
    }

    // Grab one closing compositor frame to anchor exact end timestamp
    shootEndEpochSec = Date.now() / 1000;
    const endSnapBuf = await page.screenshot({ type: 'jpeg', quality: 92 });
    const endName = `f_${String(++frameSeq).padStart(6, '0')}.jpg`;
    fs.writeFileSync(path.join(framesDir, endName), endSnapBuf);
    frames.push({ name: endName, ts: shootEndEpochSec });

    screencastActive = false;
    await cdp.send('Page.stopScreencast').catch(() => {});
    audioMeta = await page.evaluate(() => window.__REC_AUDIO__.stop());
    await new Promise(resolve => audioStream.end(resolve));

    console.log(`Capture complete: ${frames.length} screencast frames, runtimeErrors=${runtimeErrors.length}`);
    console.log('Audio capture stats:', JSON.stringify(audioMeta));

    if (runtimeErrors.length > 0) {
      console.error('RUNTIME ERRORS DETECTED:', JSON.stringify(runtimeErrors, null, 2));
      throw new Error(`Aborting mux due to ${runtimeErrors.length} runtime errors during recording`);
    }
    if (frames.length < 10) {
      throw new Error(`Too few captured video frames (${frames.length})`);
    }

    // Build exact wall-clock FFmpeg concat demuxer script
    frames.sort((a, b) => a.ts - b.ts);
    const firstFrameTs = frames[0].ts;
    const lastFrameTs = Math.max(shootEndEpochSec, frames[frames.length - 1].ts + 0.05);
    const totalDurationSec = lastFrameTs - firstFrameTs;
    const audioStartSec = (audioMeta.audioStartEpochMs || (shootStartEpochSec * 1000)) / 1000;
    const audioOffsetSec = audioStartSec - firstFrameTs;

    console.log(`Timeline: firstFrame=${firstFrameTs.toFixed(3)}s, totalDur=${totalDurationSec.toFixed(2)}s, audioOffset=${audioOffsetSec.toFixed(4)}s`);

    const concatLines = ['ffconcat version 1.0'];
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const nextTs = i + 1 < frames.length ? frames[i + 1].ts : lastFrameTs;
      const dur = Math.max(0.008, nextTs - f.ts);
      concatLines.push(`file '${f.name}'`);
      concatLines.push(`duration ${dur.toFixed(6)}`);
    }
    // FFmpeg concat demuxer requires repeating the final file entry without duration
    concatLines.push(`file '${frames[frames.length - 1].name}'`);
    const concatPath = path.join(framesDir, 'frames.txt');
    fs.writeFileSync(concatPath, concatLines.join('\n') + '\n', 'utf8');

    // Compute view-aware timeline segments for Douyin 9:16 vertical composition & subtitle placement:
    const rawTrans = Array.isArray(audioMeta?.layoutTransitions) ? audioMeta.layoutTransitions : [];
    const modeAIntervals = [];
    for (let i = 0; i < rawTrans.length; i++) {
      if (rawTrans[i].mode !== 'A') continue;
      const sSec = Math.max(0, (rawTrans[i].epochMs / 1000) - firstFrameTs);
      const eSec = i + 1 < rawTrans.length
        ? Math.min(totalDurationSec, (rawTrans[i + 1].epochMs / 1000) - firstFrameTs)
        : totalDurationSec;
      if (eSec - sSec >= 0.15) {
        const prev = modeAIntervals[modeAIntervals.length - 1];
        if (prev && sSec - prev[1] < 0.25) prev[1] = eSec;
        else modeAIntervals.push([Number(sSec.toFixed(2)), Number(eSec.toFixed(2))]);
      }
    }
    console.log(`Douyin view-aware Mode A (desktop+#whitebox) intervals:`, JSON.stringify(modeAIntervals));

    // Normalize & de-overlap protagonist inner-monologue subtitle cues against firstFrameTs
    const normalizedCues = director.subtitleCues
      .map(c => ({
        startSec: Math.max(0.08, c.startEpoch - firstFrameTs),
        endSec: Math.min(totalDurationSec - 0.1, c.endEpoch - firstFrameTs),
        text: c.text,
        style: c.style
      }))
      .filter(c => c.endSec - c.startSec >= 0.5)
      .sort((a, b) => a.startSec - b.startSec);

    for (let i = 0; i < normalizedCues.length - 1; i++) {
      const cur = normalizedCues[i];
      const nxt = normalizedCues[i + 1];
      if (cur.endSec > nxt.startSec - 0.10) {
        cur.endSec = Math.max(cur.startSec + 0.6, nxt.startSec - 0.10);
      }
    }

    const hasSubs = normalizedCues.length > 0 && config.subtitles !== false;
    if (hasSubs) {
      fs.writeFileSync(path.join(workDir, 'subs_bili.ass'), '\uFEFF' + buildAssSubtitles(normalizedCues, modeAIntervals, 'bilibili'), 'utf8');
      fs.writeFileSync(path.join(workDir, 'subs_douyin.ass'), '\uFEFF' + buildAssSubtitles(normalizedCues, modeAIntervals, 'douyin'), 'utf8');
      console.log(`Generated ${normalizedCues.length} step-synced inner-monologue subtitle cues (subs_bili.ass & subs_douyin.ass)`);
    }

    const biliOut = path.join(OUTPUT_DIR, config.outputs?.bilibili || `${epId}_bilibili_1080p60.mp4`);
    const douyinOut = path.join(OUTPUT_DIR, config.outputs?.douyin || `${epId}_douyin_vertical.mp4`);
    const biliSubVf = hasSubs ? ',ass=subs_bili.ass' : '';

    // Resolve optional external BGM configuration (--bgm CLI flag or config.bgm object)
    const bgmSpec = cliBgmPath
      ? Object.assign({}, config.bgm || {}, { file: cliBgmPath })
      : (config.bgm && config.bgm.file ? config.bgm : null);
    const resolvedBgmPath = bgmSpec?.file
      ? path.resolve(path.dirname(epPath), bgmSpec.file)
      : null;
    const hasBgm = !!(resolvedBgmPath && fs.existsSync(resolvedBgmPath));
    if (bgmSpec?.file && !hasBgm) {
      console.warn(`[BGM] Configured file not found (${resolvedBgmPath}), falling back to game audio only.`);
    }

    console.log(`\nMuxing Bilibili 1080p60 -> ${biliOut}${hasBgm ? ` (with BGM: ${path.basename(resolvedBgmPath)})` : ''}`);
    if (hasBgm) {
      const bgmVol = Number(bgmSpec.volume ?? 0.26);
      const bgmSeek = Number(bgmSpec.musicOffsetSec ?? 0);
      const bgmDelayMs = Math.max(0, Math.round(Number(bgmSpec.startAtSec ?? 0) * 1000));
      const fadeIn = Number(bgmSpec.fadeInSec ?? 1.0);
      const fadeOut = Number(bgmSpec.fadeOutSec ?? 1.8);
      const muteWindows = Array.isArray(bgmSpec.muteWindows) ? bgmSpec.muteWindows : [];
      const muteExpr = muteWindows.length
        ? muteWindows.map(([a, b]) => `between(t,${Number(a).toFixed(2)},${Number(b).toFixed(2)})`).join('+')
        : '';

      const bgmChain = [
        `[2:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo`,
        `volume=${bgmVol.toFixed(3)}`,
        muteExpr ? `volume=enable='${muteExpr}':volume=0` : null,
        fadeIn > 0 ? `afade=t=in:st=0:d=${fadeIn.toFixed(2)}` : null,
        bgmDelayMs > 0 ? `adelay=${bgmDelayMs}|${bgmDelayMs}` : null,
        fadeOut > 0 && totalDurationSec > fadeOut + 1 ? `afade=t=out:st=${(totalDurationSec - fadeOut).toFixed(2)}:d=${fadeOut.toFixed(2)}` : null
      ].filter(Boolean).join(',');

      const audioFilter = bgmSpec.ducking === false
        ? `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[sfx];${bgmChain}[bgm];[sfx][bgm]amix=inputs=2:duration=first:dropout_transition=0,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`
        : `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=2[sfx_sc][sfx_mix];${bgmChain}[bgm_raw];[bgm_raw][sfx_sc]sidechaincompress=threshold=0.018:ratio=5:attack=18:release=320[bgm_duck];[sfx_mix][bgm_duck]amix=inputs=2:duration=first:dropout_transition=0,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`;

      runCmd(FFMPEG_BIN, [
        '-y',
        '-f', 'concat', '-safe', '0', '-i', concatPath,
        '-itsoffset', audioOffsetSec.toFixed(4), '-i', rawAudioPath,
        '-stream_loop', '-1', '-ss', bgmSeek.toFixed(3), '-i', resolvedBgmPath,
        '-filter_complex', `[0:v]fps=60,scale=1920:1080:flags=lanczos${biliSubVf}[vout];${audioFilter}`,
        '-map', '[vout]', '-map', '[aout]',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-t', totalDurationSec.toFixed(3),
        '-movflags', '+faststart',
        biliOut
      ], 'FFmpeg Bilibili 1080p60 + BGM', { cwd: workDir });
    } else {
      runCmd(FFMPEG_BIN, [
        '-y',
        '-f', 'concat', '-safe', '0', '-i', concatPath,
        '-itsoffset', audioOffsetSec.toFixed(4),
        '-i', rawAudioPath,
        '-map', '0:v:0', '-map', '1:a:0',
        '-vf', `fps=60,scale=1920:1080:flags=lanczos${biliSubVf}`,
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p',
        '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-t', totalDurationSec.toFixed(3),
        '-movflags', '+faststart',
        biliOut
      ], 'FFmpeg Bilibili 1080p60', { cwd: workDir });
    }

    const modeBGraph = [
      '[vsrcB]split=2[b_top_in][b_bot_in]',
      '[b_top_in]scale=1080:608:flags=lanczos[b_top]',
      '[b_bot_in]crop=980:880:470:100,scale=1080:1312:flags=lanczos[b_bot]',
      '[b_top][b_bot]vstack=inputs=2,drawbox=x=0:y=607:w=1080:h=3:color=0x2C2A26:t=fill'
    ].join(';');

    const modeAGraph = [
      '[vsrcA]split=2[a_top_in][a_bot_in]',
      '[a_top_in]crop=1148:1022:500:0,scale=1080:962:flags=lanczos[a_top]',
      '[a_bot_in]crop=430:382:90:658,scale=1080:958:flags=lanczos,drawbox=x=0:y=0:w=1080:h=10:color=0xFAF9F5@0.88:t=fill[a_bot]',
      '[a_top][a_bot]vstack=inputs=2,drawbox=x=0:y=961:w=1080:h=3:color=0x2C2A26:t=fill'
    ].join(';');

    const subTail = hasSubs ? ',ass=subs_douyin.ass' : '';
    let douyinFilter;
    if (modeAIntervals.length === 0) {
      douyinFilter = `[0:v]fps=60,scale=1920:1080:flags=lanczos[vsrcB];${modeBGraph}${subTail}[v]`;
    } else if (modeAIntervals.length === 1 && modeAIntervals[0][0] <= 0.2 && modeAIntervals[0][1] >= totalDurationSec - 0.2) {
      douyinFilter = `[0:v]fps=60,scale=1920:1080:flags=lanczos[vsrcA];${modeAGraph}${subTail}[v]`;
    } else {
      const enableExpr = modeAIntervals.map(([s, e]) => `between(t,${s},${e})`).join('+');
      douyinFilter = `[0:v]fps=60,scale=1920:1080:flags=lanczos,split=2[vsrcB][vsrcA];${modeBGraph}[vb];${modeAGraph}[va];[vb][va]overlay=0:0:enable='${enableExpr}'${subTail}[v]`;
    }

    console.log(`Exporting Douyin 1080x1920 60fps${hasSubs ? ' + inner-monologue subtitles' : ''} -> ${douyinOut}`);
    runCmd(FFMPEG_BIN, [
      '-y',
      '-f', 'concat', '-safe', '0', '-i', concatPath,
      '-i', biliOut,
      '-filter_complex', douyinFilter,
      '-map', '[v]', '-map', '1:a:0',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p',
      '-c:a', 'copy',
      '-t', totalDurationSec.toFixed(3),
      '-movflags', '+faststart',
      douyinOut
    ], 'FFmpeg Douyin Vertical 1080x1920', { cwd: workDir });

    // Write shooting report JSON for QA verification
    const reportPath = path.join(OUTPUT_DIR, `${epId}_report.json`);
    fs.writeFileSync(reportPath, JSON.stringify({
      id: epId,
      biliOut,
      douyinOut,
      bgmUsed: hasBgm ? resolvedBgmPath : null,
      subtitleCount: normalizedCues.length,
      douyinModeAIntervals: modeAIntervals,
      framesCaptured: frames.length,
      totalDurationSec: Number(totalDurationSec.toFixed(3)),
      audioOffsetSec: Number(audioOffsetSec.toFixed(4)),
      audioStats: audioMeta?.stats || null,
      runtimeErrors
    }, null, 2), 'utf8');

    console.log('\n=== DONE ===');
    console.log(`Bilibili: ${biliOut}`);
    console.log(`Douyin:   ${douyinOut}`);
    console.log(`Report:   ${reportPath}`);
  } finally {
    await browser.close().catch(() => {});
    server.close();
    // Keep clean workspace by removing temporary JPEG frames after export
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch(err => {
  console.error('SHOOT FAILED:', err);
  process.exit(1);
});
