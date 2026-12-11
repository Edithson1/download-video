# Recorte

Página en español para descargar un video público o un fragmento como MP4 o MP3. Acepta enlaces de videos de TikTok, YouTube (incluidos Shorts), Instagram, X y Facebook.

## Vercel

Importa `Edithson1/download-video` desde **Add New → Project** en Vercel. Usa la raíz del repositorio y selecciona el preset **FastAPI** si Vercel solicita uno. El servicio usa Python 3.13 y Vercel instala las dependencias de `requirements.txt`. Conserva Fluid Compute para que `/api/download` tenga hasta 300 segundos. El proyecto funciona con las variables de entorno que Vercel configura por defecto.

Tras desplegar, pega el enlace de un video público y prueba un fragmento corto. La disponibilidad de cada enlace depende de lo que su plataforma entregue al servidor. Una publicación eliminada, privada o bloqueada a la red de Vercel devuelve un mensaje en la página.

## Ejecución local

```powershell
py -3.13 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe -m uvicorn app:app
```

Abre `http://127.0.0.1:8000/`.

Las pruebas reproducibles de enlaces, redirecciones y conversión se ejecutan con `.venv\Scripts\python.exe -m unittest discover -s tests`.

## Formato y controles

- Video completo de hasta 10 minutos o fragmento de hasta 3 minutos. Se admite un origen de hasta 160 MiB.
- El MP4 usa H.264, con audio AAC cuando existe una pista compatible. El selector ofrece resoluciones de hasta 1080p según el origen. El MP3 permite elegir la tasa de bits del audio disponible y muestra opciones estándar cuando la plataforma omite la tasa de origen.
- El nombre del archivo se basa en el título que devuelve la plataforma. Los caracteres incompatibles con nombres de archivo se ajustan antes de guardar.
- TikTok prioriza los formatos sin marca identificados por el extractor. Usa el selector de fragmento para quitar una pantalla final integrada en el video.
- La página carga sus propios recursos. El servidor valida los enlaces y las redirecciones HTTPS, restringe el acceso a plataformas y CDN permitidas y elimina los temporales al terminar. FFmpeg procesa archivos locales, recodifica las pistas seleccionadas y descarta metadatos, subtítulos y pistas adjuntas.

## API

| Método y ruta | Entrada JSON | Respuesta |
| --- | --- | --- |
| `POST /api/inspect` | `{"url":"https://youtu.be/…"}` | Título, plataforma, duración en segundos y `formats` con las calidades por formato. |
| `POST /api/download` | `{"url":"https://youtu.be/…","format":"mp4","quality":720}` | MP4 completo de hasta 720p por streaming. |
| `POST /api/download` | `{"url":"https://youtu.be/…","format":"mp3","quality":96,"start":15.5,"end":30}` | MP3 a 96 kbps del intervalo en segundos. |

`format` es opcional y su valor predeterminado es `mp4`. `quality` es una de las calidades devueltas por `formats`. Si se omite o vale `null`, se aplica una calidad automática. La respuesta incluye el nombre del archivo en `Content-Disposition`.

Los errores esperados devuelven un objeto JSON con `error` (código) y `message` (texto en español). Un enlace o intervalo inválido da 400, un video o formato inaccesible da 422, una instancia ocupada da 503 y un procesamiento agotado da 504.
