# YT Downloader

Aplicação simples para baixar vídeos com `yt-dlp`, usando Next.js na interface e FastAPI no serviço de download.

## Rodar com Docker

```bash
docker compose up --build
```

Abra [http://localhost:3000](http://localhost:3000), cole a URL de um vídeo do YouTube ou TikTok, escolha a qualidade e clique em **Baixar vídeo**. O arquivo é transmitido ao navegador quando o download terminar.

Para encerrar:

```bash
docker compose down
```

## Desenvolvimento local

- API: instale `api/requirements.txt` e execute `uvicorn main:app --reload --host 0.0.0.0 --port 8000` dentro de `api/`.
- A API também precisa de `ffmpeg` e `ffprobe` disponíveis no `PATH`; a imagem Docker já instala o FFmpeg.
- Interface: execute `npm install` e `npm run dev` dentro de `web/`, com `API_URL=http://localhost:8000`.

Use apenas para baixar conteúdo que você tem autorização para salvar e respeite os termos dos sites de origem.
