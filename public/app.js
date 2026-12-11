"use strict";

const byId = (id) => document.getElementById(id);
const url = byId("video-url");
const sourceMessage = byId("source-message");
const exportMessage = byId("export-message");
const fieldset = byId("export-fields");
const fullMode = byId("mode-full");
const clipMode = byId("mode-clip");
const startTime = byId("clip-start");
const endTime = byId("clip-end");
const startRange = byId("start-range");
const endRange = byId("end-range");
const timeline = byId("timeline");
const saveLink = byId("save-link");
const progress = byId("download-progress");
const pasteButton = byId("paste-link");
const fileFormat = byId("file-format");
const fileQuality = byId("file-quality");
const formatHint = byId("format-hint");
const videoUpload = byId("video-upload");
const chooseUpload = byId("choose-upload");
const apiOrigin = document.querySelector('meta[name="recorte-api-origin"]')?.content ?? "";

const maxFull = 600;
const maxClip = 180;
const maxFile = 110 * 1024 * 1024;
const maxUpload = 80 * 1024 * 1024;
const uploadFormats = {mp4: [null, 1080, 720, 480, 360, 240], mp3: [320, 256, 192, 128, 96, 64]};
const mediaTypes = {mp4: "video/mp4", mp3: "audio/mpeg"};
let source = null;
let searchRequest = null;
let savedUrl = null;

class MessageError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

function notice(element, text, kind = "") {
  element.textContent = text;
  element.dataset.kind = kind;
  element.hidden = !text;
}

function dropDownload() {
  if (savedUrl) URL.revokeObjectURL(savedUrl);
  savedUrl = null;
  saveLink.removeAttribute("href");
  saveLink.hidden = true;
}

function clearResult() {
  dropDownload();
  notice(exportMessage, "");
}

function updateQualities() {
  const format = fileFormat.value;
  fileQuality.replaceChildren(...source.formats[format].map((level) => {
    const suffix = format === "mp3" ? " kbps" : "p";
    const prefix = source.file && format === "mp4" ? "Hasta " : "";
    return new Option(level === null ? "Automática" : prefix + level + suffix, level ?? "");
  }));
  if (source.file && format === "mp3") fileQuality.value = "128";
}

function formatTime(seconds) {
  const milliseconds = Math.round(seconds * 1000);
  const whole = Math.floor(milliseconds / 1000);
  const hour = Math.floor(whole / 3600);
  const minute = Math.floor(whole / 60) % 60;
  const second = String(whole % 60).padStart(2, "0");
  const fraction = String(milliseconds % 1000).padStart(3, "0").replace(/0+$/, "");
  const clock = hour ? hour + ":" + String(minute).padStart(2, "0") : String(minute);
  return clock + ":" + second + (fraction ? "." + fraction : "");
}

function parseTime(value) {
  const time = value.trim().replace(",", ".");
  if (/^\d+(?:\.\d{1,3})?$/.test(time)) return Number(time);
  if (!/^(?:\d+:)?\d+:\d{1,2}(?:\.\d{1,3})?$/.test(time)) return NaN;
  const parts = time.split(":").map(Number);
  if (parts.at(-1) >= 60 || (parts.length === 3 && parts[1] >= 60)) return NaN;
  return parts.reduce((sum, part) => sum * 60 + part, 0);
}

function rounded(time) {
  return Math.round(time * 1000) / 1000;
}

function updateSelection() {
  const duration = source?.duration || 1;
  const start = clipMode.checked ? parseTime(startTime.value) : 0;
  const end = clipMode.checked ? parseTime(endTime.value) : duration;
  const valid = Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && end <= duration;
  timeline.style.setProperty("--start", (valid ? 100 * start / duration : 0) + "%");
  timeline.style.setProperty("--end", (valid ? 100 * end / duration : 0) + "%");
  if (valid) {
    startRange.value = String(start);
    endRange.value = String(end);
  }
}

function updateMode() {
  byId("clip-controls").hidden = !clipMode.checked || !source;
  const hasFile = Boolean(source?.file);
  timeline.hidden = hasFile;
  byId("time-ruler").hidden = hasFile;
  startRange.hidden = hasFile;
  endRange.hidden = hasFile;
  byId("download-label").textContent = clipMode.checked ? "Preparar fragmento" : "Preparar descarga";
  updateSelection();
}

function resetSource() {
  searchRequest?.abort();
  searchRequest = null;
  byId("inspect").disabled = !apiOrigin;
  chooseUpload.disabled = !apiOrigin;
  videoUpload.value = "";
  byId("inspect").textContent = "Buscar video";
  source = null;
  fieldset.disabled = true;
  byId("source-result").hidden = true;
  byId("ruler-end").textContent = "--:--";
  fullMode.checked = true;
  fullMode.disabled = false;
  for (const option of fileFormat.options) option.disabled = false;
  fileFormat.value = "mp4";
  fileQuality.replaceChildren(new Option("Busca un video", ""));
  formatHint.hidden = true;
  dropDownload();
  notice(sourceMessage, apiOrigin ? "" : "El servidor de descargas está pendiente de configuración.");
  notice(exportMessage, "Busca un video para activar la descarga.");
  updateMode();
}

function setUploadSource() {
  const file = videoUpload.files[0];
  if (!file || !apiOrigin) return;
  resetSource();
  url.value = "";
  if (!/\.(mp4|m4v)$/i.test(file.name) || file.size < 8) {
    notice(sourceMessage, "Selecciona un archivo MP4 válido.", "error");
    return;
  }
  if (file.size > maxUpload) {
    notice(sourceMessage, "El archivo MP4 puede pesar hasta 80 MB.", "error");
    return;
  }
  source = {file, duration: null, formats: uploadFormats};
  updateQualities();
  byId("video-title").textContent = file.name;
  byId("video-platform").textContent = "Archivo MP4";
  byId("video-duration").hidden = true;
  byId("source-result").hidden = false;
  startTime.value = "0:00";
  endTime.value = "0:30";
  fieldset.disabled = false;
  notice(exportMessage, "");
  updateMode();
}

async function waitForBackend(messageElement, signal) {
  const deadline = Date.now() + 75_000;
  for (;;) {
    signal?.throwIfAborted();
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new MessageError("El servidor de descargas no respondió. Inténtalo de nuevo en un momento.");
    }
    const timeout = AbortSignal.timeout(Math.min(remaining, 6000));
    try {
      const response = await fetch(apiOrigin + "/health", {
        credentials: "omit", cache: "no-store", redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.ok && response.headers.get("Content-Type")?.startsWith("application/json")) {
        const health = await response.json();
        if (health.status === "ok") return;
      }
    } catch {
      signal?.throwIfAborted();
    }
    notice(messageElement, "Iniciando el servidor de descargas…");
    await new Promise((resolve) => setTimeout(resolve, Math.min(remaining, 3500)));
  }
}

async function postToBackend(path, {headers, body, signal}) {
  const response = await fetch(apiOrigin + path, {
    mode: "cors",
    method: "POST",
    headers,
    body,
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new MessageError(error?.message || "El servidor no pudo completar la solicitud.", error?.error);
  }
  return response;
}

function postVideo(path, payload, signal) {
  return postToBackend(path, {
    headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload), signal,
  });
}

function postUploadedFile(file, payload) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(payload)) {
    if (value !== null) params.set(key, value);
  }
  return postToBackend("/api/convert-file?" + params, {
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Recorte-Filename": encodeURIComponent(file.name),
    },
    body: file,
  });
}

function errorMessage(error, fallback) {
  if (!(error instanceof MessageError)) return fallback;
  if (error.code === "youtube_verification_required") {
    return error.message + " Si tienes el MP4 original, súbelo para convertirlo en Render.";
  }
  return error.message;
}

async function findVideo(event) {
  event.preventDefault();
  if (!apiOrigin) return;
  const link = url.value.trim();
  resetSource();
  const request = new AbortController();
  searchRequest = request;
  byId("inspect").textContent = "Buscando…";
  byId("inspect").disabled = true;
  notice(sourceMessage, "Buscando el video en la plataforma…");
  try {
    await waitForBackend(sourceMessage, request.signal);
    request.signal.throwIfAborted();
    notice(sourceMessage, "Buscando el video en la plataforma…");
    const response = await postVideo("/api/inspect", {url: link}, request.signal);
    const data = await response.json();
    if (searchRequest !== request) return;
    if (!Number.isFinite(data.duration) || data.duration <= 0) {
      throw new MessageError("No se pudo determinar cuánto dura el video.");
    }
    const formats = data.formats;
    if (!Array.isArray(formats?.mp4) || !Array.isArray(formats?.mp3)
        || (!formats.mp4.length && !formats.mp3.length)) {
      throw new MessageError("El video no tiene formatos disponibles para descargar.");
    }
    source = {url: link, duration: data.duration, formats};
    for (const option of fileFormat.options) option.disabled = !formats[option.value].length;
    fileFormat.value = formats.mp4.length ? "mp4" : "mp3";
    formatHint.hidden = Boolean(formats.mp3.length);
    formatHint.textContent = "No hay una pista de audio disponible para MP3.";
    updateQualities();
    byId("video-title").textContent = data.title;
    byId("video-platform").textContent = data.platform;
    byId("video-duration").textContent = formatTime(data.duration);
    byId("video-duration").hidden = false;
    byId("source-result").hidden = false;
    byId("ruler-end").textContent = formatTime(data.duration);
    startTime.value = "0:00";
    endTime.value = formatTime(Math.min(data.duration, 30));
    startRange.max = String(data.duration);
    endRange.max = String(data.duration);
    const longVideo = data.duration > maxFull;
    fullMode.disabled = longVideo;
    clipMode.checked = longVideo;
    fullMode.checked = !longVideo;
    fieldset.disabled = false;
    notice(sourceMessage, "");
    notice(exportMessage, longVideo ? "El video supera 10 minutos. Selecciona el fragmento que quieres guardar." : "");
    updateMode();
  } catch (error) {
    if (searchRequest === request) {
      notice(sourceMessage, errorMessage(error, "No se pudo buscar el video. Inténtalo de nuevo."), "error");
    }
  } finally {
    if (searchRequest === request) {
      searchRequest = null;
      byId("inspect").textContent = "Buscar video";
      byId("inspect").disabled = false;
    }
  }
}

function cutPayload() {
  if (!clipMode.checked) return {};
  const start = rounded(parseTime(startTime.value));
  const end = rounded(parseTime(endTime.value));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start
      || (source.duration !== null && end > source.duration)) {
    throw new MessageError("El inicio debe ser anterior al fin y ambos deben estar dentro del video.");
  }
  if (rounded(end - start) > maxClip) {
    throw new MessageError("Reduce el fragmento a 3 minutos o menos.");
  }
  return {start, end};
}

async function readMedia(response, format) {
  const size = Number(response.headers.get("X-Video-Length"));
  const mimeType = mediaTypes[format];
  const minimum = format === "mp3" ? 4 : 1024;
  const label = format.toUpperCase();
  if (response.headers.get("Content-Type")?.split(";")[0] !== mimeType
      || !Number.isInteger(size) || size < minimum || size > maxFile || !response.body) {
    throw new MessageError("La respuesta no contiene un archivo " + label + " válido.");
  }
  const chunks = [];
  let received = 0;
  const reader = response.body.getReader();
  notice(exportMessage, "Recibiendo el " + label + "…");
  progress.max = size;
  progress.value = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > size) {
        await reader.cancel();
        throw new MessageError("El tamaño recibido no coincide con el del archivo.");
      }
      chunks.push(value);
      progress.value = received;
    }
  } finally {
    reader.releaseLock();
  }
  if (received !== size) throw new MessageError("El archivo llegó incompleto. Vuelve a preparar la descarga.");
  const blob = new Blob(chunks, {type: mimeType});
  const header = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  const valid = format === "mp4"
    ? String.fromCharCode(...header.slice(4, 8)) === "ftyp"
    : header[0] === 0xff && (header[1] & 0xe6) === 0xe2 && ![0, 15].includes(header[2] >> 4);
  if (!valid) throw new MessageError("El archivo recibido no es un " + label + " válido.");
  return blob;
}

function mediaFilename(response, format) {
  const disposition = response.headers.get("Content-Disposition") || "";
  const encoded = disposition.match(/(?:^|;\s*)filename\*=UTF-8''([^;]+)/i)?.[1];
  const fallback = disposition.match(/(?:^|;\s*)filename="([^"]+)"/i)?.[1];
  let name = fallback;
  if (encoded) {
    try {
      name = decodeURIComponent(encoded);
    } catch {
      // Keep the ASCII name when a client cannot read the UTF-8 value.
    }
  }
  if (name?.endsWith("." + format) && !/[<>:"/\\|?*\x00-\x1f\x7f]/.test(name)) return name;
  return "Recorte." + format;
}

async function prepareDownload(event) {
  event.preventDefault();
  if (!source || fieldset.disabled) return;
  const format = fileFormat.value;
  const label = format.toUpperCase();
  const file = source.file;
  let payload;
  try {
    const quality = fileQuality.value === "" ? null : Number(fileQuality.value);
    payload = {format, quality, ...cutPayload()};
  } catch (error) {
    notice(exportMessage, error.message, "error");
    return;
  }
  dropDownload();
  fieldset.disabled = true;
  url.disabled = true;
  byId("inspect").disabled = true;
  pasteButton.disabled = true;
  chooseUpload.disabled = true;
  progress.removeAttribute("value");
  progress.hidden = false;
  notice(exportMessage, "Preparando el " + label + ". Esto puede tardar un momento.");
  try {
    await waitForBackend(exportMessage);
    notice(exportMessage, file ? "Enviando el archivo y preparando el " + label + "…" : "Preparando el " + label + "…");
    const response = file ? await postUploadedFile(file, payload)
      : await postVideo("/api/download", {url: source.url, ...payload});
    const blob = await readMedia(response, format);
    savedUrl = URL.createObjectURL(blob);
    saveLink.href = savedUrl;
    saveLink.download = mediaFilename(response, format);
    saveLink.textContent = "Guardar " + label + " de nuevo";
    saveLink.hidden = false;
    saveLink.click();
    notice(exportMessage, "Tu " + label + " está listo.", "success");
  } catch (error) {
    notice(exportMessage, errorMessage(error, "La descarga se interrumpió. Inténtalo de nuevo."), "error");
  } finally {
    progress.hidden = true;
    fieldset.disabled = false;
    url.disabled = false;
    byId("inspect").disabled = false;
    pasteButton.disabled = false;
    chooseUpload.disabled = false;
  }
}

byId("source-form").addEventListener("submit", findVideo);
byId("export-form").addEventListener("submit", prepareDownload);
url.addEventListener("input", resetSource);
chooseUpload.addEventListener("click", () => videoUpload.click());
videoUpload.addEventListener("change", setUploadSource);
fileFormat.addEventListener("change", () => {
  clearResult();
  updateQualities();
});
fileQuality.addEventListener("change", clearResult);
for (const mode of [fullMode, clipMode]) {
  mode.addEventListener("change", () => {
    clearResult();
    updateMode();
  });
}
for (const input of [startTime, endTime]) {
  input.addEventListener("input", () => {
    clearResult();
    updateSelection();
  });
}
startRange.addEventListener("input", () => {
  clearResult();
  startTime.value = formatTime(Number(startRange.value));
  updateSelection();
});
endRange.addEventListener("input", () => {
  clearResult();
  endTime.value = formatTime(Number(endRange.value));
  updateSelection();
});
document.querySelector(".help-link").addEventListener("click", () => {
  byId("formatos").open = true;
});

if (navigator.clipboard?.readText) {
  pasteButton.hidden = false;
  pasteButton.addEventListener("click", async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) throw new MessageError("Copia primero el enlace del video.");
      url.value = text;
      resetSource();
    } catch (error) {
      notice(sourceMessage, error instanceof MessageError ? error.message : "Pega el enlace directamente en el campo.");
    }
    url.focus();
  });
}

resetSource();
