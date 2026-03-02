const inputText = document.getElementById("inputText");
const themeSelect = document.getElementById("themeSelect");
const soundEnabledInput = document.getElementById("soundEnabled");
const soundProfileSelect = document.getElementById("soundProfile");
const soundVolumeInput = document.getElementById("soundVolume");
const speedInput = document.getElementById("speed");
const fontSizeInput = document.getElementById("fontSize");
const windowTitleInput = document.getElementById("windowTitle");
const typed = document.getElementById("typed");
const terminal = document.getElementById("terminal");
const windowTitleDisplay = document.getElementById("windowTitleDisplay");
const startBtn = document.getElementById("startBtn");
const clearBtn = document.getElementById("clearBtn");
const exportBtn = document.getElementById("exportBtn");
const exportStatus = document.getElementById("exportStatus");

const EXPORT_WIDTH = 1920;
const EXPORT_HEIGHT = 1080;
const EXPORT_FPS = 60;
const CURSOR_BLINK_MS = 500;
const EXPORT_END_HOLD_MS = 1000;
const SOUND_START_LEAD_SEC = 0.12;

let currentJob = null;
let exportInProgress = false;
let liveAudioContext = null;
const noiseBufferByContext = new WeakMap();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nextAnimationFrame = () =>
  new Promise((resolve) => {
    requestAnimationFrame(resolve);
  });
const pausePattern = /^<pause:\s*(\d+(?:\.\d+)?)\s*(ms|s)\s*>/i;
const clearPattern = /^<clear\s*>/i;
const exportThemes = {
  dark: {
    bgHighlight: "#223d73",
    bg: "#0f1830",
    terminal: "#0a0f1a",
    terminalBorder: "#1f2f52",
    terminalHeader: "#111c33",
    terminalHeaderBorder: "#1c2946",
    title: "#95a9d6",
    text: "#6ee7b7",
  },
  light: {
    bgHighlight: "#ffffff",
    bg: "#d5e8ff",
    terminal: "#f8fbff",
    terminalBorder: "#b8cceb",
    terminalHeader: "#e9f2ff",
    terminalHeaderBorder: "#c3d6f3",
    title: "#4f6590",
    text: "#0d6c50",
  },
};
const soundProfiles = {
  blue: {
    oscType: "square",
    baseFreq: 1240,
    spread: 360,
    mod: 19,
    toneAttack: 0.002,
    toneDecay: 0.045,
    toneGain: 0.28,
    noiseType: "bandpass",
    noiseFreq: 2900,
    noiseQ: 1.2,
    noiseAttack: 0.0015,
    noiseDecay: 0.018,
    noiseGain: 0.2,
  },
  brown: {
    oscType: "triangle",
    baseFreq: 760,
    spread: 220,
    mod: 13,
    toneAttack: 0.003,
    toneDecay: 0.07,
    toneGain: 0.24,
    noiseType: "lowpass",
    noiseFreq: 1200,
    noiseQ: 0.7,
    noiseAttack: 0.002,
    noiseDecay: 0.028,
    noiseGain: 0.16,
  },
  linear: {
    oscType: "sine",
    baseFreq: 980,
    spread: 180,
    mod: 11,
    toneAttack: 0.0018,
    toneDecay: 0.03,
    toneGain: 0.16,
    noiseType: "highpass",
    noiseFreq: 3500,
    noiseQ: 0.8,
    noiseAttack: 0.001,
    noiseDecay: 0.012,
    noiseGain: 0.1,
  },
  typewriter: {
    oscType: "square",
    baseFreq: 980,
    spread: 520,
    mod: 23,
    toneAttack: 0.0015,
    toneDecay: 0.06,
    toneGain: 0.22,
    noiseType: "bandpass",
    noiseFreq: 2400,
    noiseQ: 2.3,
    noiseAttack: 0.001,
    noiseDecay: 0.02,
    noiseGain: 0.28,
  },
};

function getAudioContextCtor() {
  return window.AudioContext || window.webkitAudioContext || null;
}

function isSoundEnabled() {
  return soundEnabledInput.checked && Number(soundVolumeInput.value) > 0;
}

function getSoundGain() {
  return Math.max(0, Math.min(1, Number(soundVolumeInput.value) / 100));
}

function getSoundProfileKey() {
  return soundProfiles[soundProfileSelect.value] ? soundProfileSelect.value : "blue";
}

function getSoundProfile() {
  return soundProfiles[getSoundProfileKey()];
}

function shouldPlaySoundForChar(char) {
  return char !== "\n" && char !== "\r";
}

function getNoiseBuffer(audioCtx) {
  const cached = noiseBufferByContext.get(audioCtx);
  if (cached) {
    return cached;
  }

  const length = Math.floor(audioCtx.sampleRate * 0.03);
  const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * 0.7;
  }
  noiseBufferByContext.set(audioCtx, buffer);
  return buffer;
}

function getClickFrequency(char, index, profile) {
  const code = (char && char.charCodeAt(0)) || 65;
  return profile.baseFreq + ((code + index * profile.mod) % profile.spread);
}

function scheduleKeyClick(audioCtx, destination, startTime, volume, char, index, profile) {
  if (!shouldPlaySoundForChar(char) || volume <= 0) {
    return;
  }

  const tonalGain = audioCtx.createGain();
  const tonalOsc = audioCtx.createOscillator();
  tonalOsc.type = profile.oscType;
  tonalOsc.frequency.setValueAtTime(getClickFrequency(char, index, profile), startTime);
  tonalGain.gain.setValueAtTime(0.0001, startTime);
  tonalGain.gain.exponentialRampToValueAtTime(volume * profile.toneGain, startTime + profile.toneAttack);
  tonalGain.gain.exponentialRampToValueAtTime(0.0001, startTime + profile.toneDecay);
  tonalOsc.connect(tonalGain);
  tonalGain.connect(destination);
  tonalOsc.start(startTime);
  tonalOsc.stop(startTime + Math.max(profile.toneDecay + 0.005, 0.03));

  const noiseSource = audioCtx.createBufferSource();
  noiseSource.buffer = getNoiseBuffer(audioCtx);
  const noiseFilter = audioCtx.createBiquadFilter();
  noiseFilter.type = profile.noiseType;
  noiseFilter.frequency.setValueAtTime(profile.noiseFreq, startTime);
  noiseFilter.Q.setValueAtTime(profile.noiseQ, startTime);
  const noiseGain = audioCtx.createGain();
  noiseGain.gain.setValueAtTime(0.0001, startTime);
  noiseGain.gain.exponentialRampToValueAtTime(volume * profile.noiseGain, startTime + profile.noiseAttack);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, startTime + profile.noiseDecay);
  noiseSource.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(destination);
  noiseSource.start(startTime);
  noiseSource.stop(startTime + Math.max(profile.noiseDecay + 0.005, 0.02));
}

async function ensureLiveAudioContext() {
  const AudioContextCtor = getAudioContextCtor();
  if (!AudioContextCtor) {
    return null;
  }

  if (!liveAudioContext || liveAudioContext.state === "closed") {
    liveAudioContext = new AudioContextCtor();
  }

  if (liveAudioContext.state === "suspended") {
    await liveAudioContext.resume();
  }

  return liveAudioContext;
}

function playLiveKeyClick(char, index) {
  if (!isSoundEnabled()) {
    return;
  }

  const profile = getSoundProfile();
  ensureLiveAudioContext()
    .then((audioCtx) => {
      if (!audioCtx) {
        return;
      }
      const when = audioCtx.currentTime + 0.005;
      scheduleKeyClick(audioCtx, audioCtx.destination, when, getSoundGain(), char, index, profile);
    })
    .catch(() => {});
}

function parseCommandAt(text, index) {
  const chunk = text.slice(index);
  const pauseMatch = chunk.match(pausePattern);

  if (pauseMatch) {
    const amount = Number(pauseMatch[1]);
    const unit = pauseMatch[2].toLowerCase();
    const durationMs = unit === "s" ? amount * 1000 : amount;

    return {
      type: "pause",
      length: pauseMatch[0].length,
      durationMs,
    };
  }

  const clearMatch = chunk.match(clearPattern);
  if (clearMatch) {
    return {
      type: "clear",
      length: clearMatch[0].length,
    };
  }

  return null;
}

function buildTimeline(text, cps) {
  const charDelayMs = Math.max(1, Math.floor(1000 / cps));
  const events = [];
  const eventTimes = [];
  let currentTimeMs = 0;

  let i = 0;
  while (i < text.length) {
    const command = parseCommandAt(text, i);
    if (command) {
      if (command.type === "pause") {
        currentTimeMs += command.durationMs;
      } else if (command.type === "clear") {
        events.push({ type: "clear", timeMs: currentTimeMs });
        eventTimes.push(currentTimeMs);
      }
      i += command.length;
      continue;
    }

    events.push({ type: "char", timeMs: currentTimeMs, char: text[i] });
    eventTimes.push(currentTimeMs);
    currentTimeMs += charDelayMs;
    i += 1;
  }

  return {
    events,
    eventTimes,
    totalDurationMs: currentTimeMs + EXPORT_END_HOLD_MS,
    charDelayMs,
  };
}

function getVisibleTextAtTime(timeline, timeMs) {
  const eventCount = upperBound(timeline.eventTimes, timeMs);
  let visibleText = "";

  for (let i = 0; i < eventCount; i += 1) {
    const event = timeline.events[i];
    if (event.type === "clear") {
      visibleText = "";
    } else {
      visibleText += event.char;
    }
  }

  return visibleText;
}

function upperBound(values, target) {
  let left = 0;
  let right = values.length;

  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (values[middle] <= target) {
      left = middle + 1;
    } else {
      right = middle;
    }
  }

  return left;
}

function layoutLines(ctx, text, maxWidth) {
  const lines = [""];

  for (const ch of text) {
    if (ch === "\n") {
      lines.push("");
      continue;
    }

    const current = lines[lines.length - 1];
    const candidate = `${current}${ch}`;

    if (ctx.measureText(candidate).width <= maxWidth || current.length === 0) {
      lines[lines.length - 1] = candidate;
    } else {
      lines.push(ch);
    }
  }

  return lines;
}

function getWindowTitle() {
  const title = windowTitleInput.value.trim();
  return title || "bash";
}

function drawHeaderTitle(ctx, title, x, centerY, fontSizePx) {
  ctx.font = `${fontSizePx}px SFMono-Regular, Menlo, Consolas, Liberation Mono, monospace`;
  ctx.textBaseline = "alphabetic";
  const metrics = ctx.measureText(title);
  const ascent = metrics.actualBoundingBoxAscent || fontSizePx * 0.75;
  const descent = metrics.actualBoundingBoxDescent || fontSizePx * 0.25;
  const baselineY = centerY + (ascent - descent) / 2;
  ctx.fillText(title, x, baselineY);
}

function getThemeKey() {
  return themeSelect.value === "light" ? "light" : "dark";
}

function applyTheme() {
  const isLight = getThemeKey() === "light";
  document.body.classList.toggle("light-theme", isLight);
}

function drawTerminalFrame(ctx, timeline, timeMs, fontSizePx, windowTitle, theme) {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;

  const bg = ctx.createRadialGradient(width * 0.2, height * 0.12, 10, width * 0.2, height * 0.12, width * 0.9);
  bg.addColorStop(0, theme.bgHighlight);
  bg.addColorStop(1, theme.bg);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const termX = 110;
  const termY = 120;
  const termW = width - 220;
  const termH = height - 240;
  const headerH = 46;
  const contentPadding = 28;

  ctx.fillStyle = theme.terminal;
  ctx.strokeStyle = theme.terminalBorder;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(termX, termY, termW, termH, 18);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = theme.terminalHeader;
  ctx.beginPath();
  ctx.roundRect(termX, termY, termW, headerH, 18);
  ctx.fill();
  ctx.strokeStyle = theme.terminalHeaderBorder;
  ctx.beginPath();
  ctx.moveTo(termX, termY + headerH);
  ctx.lineTo(termX + termW, termY + headerH);
  ctx.stroke();

  ctx.fillStyle = "#ef4444";
  ctx.beginPath();
  ctx.arc(termX + 24, termY + headerH / 2, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.arc(termX + 46, termY + headerH / 2, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#22c55e";
  ctx.beginPath();
  ctx.arc(termX + 68, termY + headerH / 2, 7, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = theme.title;
  drawHeaderTitle(ctx, windowTitle, termX + 92, termY + headerH / 2, 20);

  const visibleText = getVisibleTextAtTime(timeline, timeMs);

  ctx.font = `${fontSizePx}px SFMono-Regular, Menlo, Consolas, Liberation Mono, monospace`;
  ctx.fillStyle = theme.text;
  ctx.textBaseline = "top";

  const contentX = termX + contentPadding;
  const contentY = termY + headerH + contentPadding;
  const contentW = termW - contentPadding * 2;
  const contentH = termH - headerH - contentPadding * 2;
  const lineHeight = Math.round(fontSizePx * 1.35);

  const lines = layoutLines(ctx, visibleText, contentW);
  const maxVisibleLines = Math.max(1, Math.floor(contentH / lineHeight));
  const startLine = Math.max(0, lines.length - maxVisibleLines);
  const visibleLines = lines.slice(startLine);

  for (let i = 0; i < visibleLines.length; i += 1) {
    ctx.fillText(visibleLines[i], contentX, contentY + i * lineHeight);
  }

  const cursorVisible = Math.floor(timeMs / CURSOR_BLINK_MS) % 2 === 0;
  if (cursorVisible) {
    const lastLine = visibleLines[visibleLines.length - 1] ?? "";
    const cursorX = contentX + ctx.measureText(lastLine).width;
    const cursorY = contentY + (visibleLines.length - 1) * lineHeight;
    const cursorW = Math.max(7, Math.round(fontSizePx * 0.7));

    ctx.fillRect(cursorX, cursorY, cursorW, Math.round(fontSizePx * 1.05));
  }
}

async function cancellableSleep(token, ms) {
  const step = 50;
  let remaining = ms;

  while (remaining > 0 && !token.canceled) {
    const waitMs = Math.min(step, remaining);
    await sleep(waitMs);
    remaining -= waitMs;
  }
}

function applyFontSize() {
  const fontSize = Number(fontSizeInput.value) || 17;
  terminal.style.fontSize = `${fontSize}px`;
}

function applyWindowTitle() {
  windowTitleDisplay.textContent = getWindowTitle();
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function getBestMimeType() {
  const candidates = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];

  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }

  return "";
}

async function exportWebM() {
  const text = inputText.value;
  const cps = Number(speedInput.value) || 30;
  const fontSize = Number(fontSizeInput.value) || 17;
  const windowTitle = getWindowTitle();
  const theme = exportThemes[getThemeKey()];
  const soundEnabled = isSoundEnabled();
  const soundGain = getSoundGain();
  const soundProfile = getSoundProfile();

  if (!text || exportInProgress) {
    return;
  }

  const mimeType = getBestMimeType();
  if (!mimeType) {
    exportStatus.textContent = "Export failed: this browser does not support WebM recording.";
    return;
  }

  exportInProgress = true;
  exportBtn.disabled = true;
  startBtn.disabled = true;
  let exportAudioContext = null;

  try {
    exportStatus.textContent = "Rendering video...";
    const timeline = buildTimeline(text, cps);
    const AudioContextCtor = getAudioContextCtor();

    const canvas = document.createElement("canvas");
    canvas.width = EXPORT_WIDTH;
    canvas.height = EXPORT_HEIGHT;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not create canvas context");
    }

    const stream = canvas.captureStream(EXPORT_FPS);
    if (soundEnabled && AudioContextCtor) {
      exportAudioContext = new AudioContextCtor();
      if (exportAudioContext.state === "suspended") {
        await exportAudioContext.resume();
      }

      const destination = exportAudioContext.createMediaStreamDestination();
      const startTime = exportAudioContext.currentTime + SOUND_START_LEAD_SEC;
      let soundIndex = 0;
      for (const event of timeline.events) {
        if (event.type !== "char") {
          continue;
        }
        scheduleKeyClick(
          exportAudioContext,
          destination,
          startTime + event.timeMs / 1000,
          soundGain,
          event.char,
          soundIndex,
          soundProfile
        );
        soundIndex += 1;
      }

      const audioTrack = destination.stream.getAudioTracks()[0];
      if (audioTrack) {
        stream.addTrack(audioTrack);
      }
    }

    const chunks = [];

    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 12_000_000,
    });

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    const stopped = new Promise((resolve, reject) => {
      recorder.onstop = resolve;
      recorder.onerror = (event) => reject(event.error || new Error("Recording failed"));
    });

    recorder.start();

    const renderStartAt = performance.now() + SOUND_START_LEAD_SEC * 1000;
    let finished = false;
    while (!finished) {
      const elapsedMs = Math.max(0, performance.now() - renderStartAt);
      const clampedTimeMs = Math.min(elapsedMs, timeline.totalDurationMs);
      drawTerminalFrame(ctx, timeline, clampedTimeMs, fontSize, windowTitle, theme);
      finished = elapsedMs >= timeline.totalDurationMs;
      if (!finished) {
        await nextAnimationFrame();
      }
    }

    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());

    const blob = new Blob(chunks, { type: "video/webm" });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    downloadBlob(blob, `terminal-typer-${stamp}.webm`);

    exportStatus.textContent = `Export complete (${EXPORT_WIDTH}x${EXPORT_HEIGHT} @ ${EXPORT_FPS}fps).`;
  } catch (error) {
    exportStatus.textContent = `Export failed: ${error.message}`;
  } finally {
    if (exportAudioContext && exportAudioContext.state !== "closed") {
      await exportAudioContext.close();
    }
    exportInProgress = false;
    exportBtn.disabled = false;
    startBtn.disabled = false;
  }
}

async function typeText(text, cps) {
  const token = { canceled: false };
  currentJob = token;
  startBtn.disabled = true;
  exportBtn.disabled = true;

  const delay = Math.max(1, Math.floor(1000 / cps));

  let i = 0;
  while (i < text.length) {
    if (token.canceled) {
      break;
    }

    const command = parseCommandAt(text, i);
    if (command) {
      if (command.type === "pause") {
        await cancellableSleep(token, command.durationMs);
      } else if (command.type === "clear") {
        typed.textContent = "";
        terminal.scrollTop = 0;
      }
      i += command.length;
      continue;
    }

    typed.textContent += text[i];
    playLiveKeyClick(text[i], i);
    terminal.scrollTop = terminal.scrollHeight;
    await cancellableSleep(token, delay);
    i += 1;
  }

  if (currentJob === token) {
    currentJob = null;
  }
  startBtn.disabled = false;
  exportBtn.disabled = exportInProgress;
}

startBtn.addEventListener("click", async () => {
  const text = inputText.value;
  const cps = Number(speedInput.value) || 30;

  if (!text) {
    return;
  }

  if (currentJob) {
    currentJob.canceled = true;
  }

  await typeText(text, cps);
});

clearBtn.addEventListener("click", () => {
  if (currentJob) {
    currentJob.canceled = true;
    currentJob = null;
  }
  typed.textContent = "";
  terminal.scrollTop = 0;
  startBtn.disabled = exportInProgress;
  exportBtn.disabled = exportInProgress;
});

exportBtn.addEventListener("click", exportWebM);
fontSizeInput.addEventListener("input", applyFontSize);
windowTitleInput.addEventListener("input", applyWindowTitle);
themeSelect.addEventListener("change", applyTheme);
applyFontSize();
applyWindowTitle();
applyTheme();
