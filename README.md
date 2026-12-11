# Recorte

Página en español para descargar un video público o guardar un fragmento como MP4. Acepta enlaces de videos de TikTok, YouTube (incluidos Shorts), Instagram, X y Facebook.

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

- Video completo de hasta 10 minutos o fragmento de hasta 3 minutos. Se admite un origen de hasta 160 MiB. La salida usa H.264, audio AAC cuando está disponible y un máximo de 1280 px en el lado más largo.
- TikTok prioriza los formatos sin marca identificados por el extractor. Usa el selector de fragmento para quitar una pantalla final integrada en el video.
- La página carga sus propios recursos. El servidor valida los enlaces y las redirecciones HTTPS, restringe el acceso a plataformas y CDN permitidas y elimina los temporales al terminar. FFmpeg procesa archivos locales, vuelve a codificar audio y video y descarta metadatos, subtítulos y pistas adjuntas.

## API

| Método y ruta | Entrada JSON | Respuesta |
| --- | --- | --- |
| `POST /api/inspect` | `{"url":"https://youtu.be/…"}` | Título, plataforma y duración en segundos. |
| `POST /api/download` | `{"url":"https://youtu.be/…"}` | MP4 completo por streaming. |
| `POST /api/download` | `{"url":"https://youtu.be/…","start":15.5,"end":30}` | MP4 del intervalo en segundos. |

Los errores esperados devuelven un objeto JSON con `error` (código) y `message` (texto en español). Un enlace o intervalo inválido da 400, un video o formato inaccesible da 422, una instancia ocupada da 503 y un procesamiento agotado da 504.
