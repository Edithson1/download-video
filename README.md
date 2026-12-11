# Recorte · Frontend

Página estática para descargar un video público o un fragmento como MP4 o MP3. Acepta enlaces de TikTok, YouTube (incluidos Shorts), Instagram, X y Facebook. El procesamiento se ejecuta en la API del repositorio [Edithson1/download-video-back](https://github.com/Edithson1/download-video-back).

## Vercel

Importa `Edithson1/download-video`, rama `main`, con el directorio raíz `./`. Usa el preset **Other** para el sitio estático. `vercel.json` configura estos valores.

| Ajuste | Valor |
| --- | --- |
| Build Command | `node scripts/build.mjs` |
| Output Directory | `dist` |
| Install Command | Vacío |

1. Si ya tienes un dominio de Vercel para Recorte, úsalo como origen del frontend. Si es un proyecto nuevo, el primer despliegue te asigna el dominio y muestra que la API está pendiente de conexión.
2. Despliega la API [en Render](https://github.com/Edithson1/download-video-back#despliegue-en-render) y configura `FRONTEND_ORIGINS` con la URL que abre el botón **Visit** en tu proyecto de Vercel.
3. En Vercel, abre **Settings → Environment Variables** y define `RENDER_API_URL` con la URL HTTPS exacta del servicio de Render. Vuelve a desplegar el frontend para que la compilación incorpore la URL.

El frontend consulta la API de Render desde el navegador. Para usar un dominio adicional, agrégalo a `FRONTEND_ORIGINS` como un origen separado por comas.

## Ejecución local

Inicia el backend en `http://127.0.0.1:8000` siguiendo su README. En este repositorio ejecuta `py -3.13 -m http.server 4173 --bind 127.0.0.1 --directory public` y abre `http://127.0.0.1:4173`.

## Formato y controles

- Video completo de hasta 10 minutos o fragmento de hasta 3 minutos. Se admite un origen de hasta 160 MiB.
- El MP4 usa H.264, con audio AAC cuando existe una pista compatible. El selector ofrece resoluciones de hasta 1080p según el origen. El MP3 permite elegir la tasa de bits del audio disponible y muestra opciones estándar cuando la plataforma omite la tasa de origen.
- El nombre del archivo se basa en el título que devuelve la plataforma. Los caracteres incompatibles con nombres de archivo se ajustan antes de guardar.
- TikTok prioriza los formatos sin marca identificados por el extractor. Usa el selector de fragmento para quitar una pantalla final integrada en el video.
- El navegador carga recursos del sitio y permite conexiones solo a la API configurada. En Render se validan los enlaces y se recodifica la descarga.
- Si YouTube exige verificar la conexión de Render, **Subir un MP4** permite convertir un archivo original de hasta 80 MB en ese servidor.
