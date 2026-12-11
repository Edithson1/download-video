import {copyFile, mkdir, readFile, writeFile} from "node:fs/promises";

const source = new URL("../public/", import.meta.url);
const output = new URL("../dist/", import.meta.url);
const localOrigin = "http://127.0.0.1:8000";
const configured = process.env.RENDER_API_URL?.trim();

function apiOrigin(value) {
  if (!value) return "";
  const url = new URL(value);
  const local = !process.env.VERCEL && url.protocol === "http:"
    && ["127.0.0.1", "localhost"].includes(url.hostname);
  if (!(url.protocol === "https:" || local) || url.pathname !== "/"
      || url.username || url.password || url.search || url.hash) {
    throw new Error("RENDER_API_URL debe ser el origen HTTPS del servicio, sin ruta ni parámetros.");
  }
  return url.origin;
}

const origin = apiOrigin(configured);
const html = await readFile(new URL("index.html", source), "utf8");
const page = html
  .replace('name="recorte-api-origin" content="' + localOrigin + '"', 'name="recorte-api-origin" content="' + origin + '"')
  .replace("connect-src " + localOrigin, "connect-src " + (origin || "'none'"));

await mkdir(output, {recursive: true});
await Promise.all([
  writeFile(new URL("index.html", output), page),
  copyFile(new URL("app.js", source), new URL("app.js", output)),
  copyFile(new URL("app.css", source), new URL("app.css", output)),
]);
console.log(origin ? "Frontend estático generado en dist/." : "Frontend generado. Configura RENDER_API_URL para habilitar las descargas.");
