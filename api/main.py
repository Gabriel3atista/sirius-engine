from __future__ import annotations

import glob
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlparse

from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from yt_dlp import YoutubeDL
from yt_dlp.utils import DownloadError

app = FastAPI(title="Video Downloader API")

class DownloadRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)
    quality: str = "best"


class FormatsRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/formats")
def list_formats(payload: FormatsRequest) -> dict[str, list[int]]:
    url = payload.url.strip()
    parsed_url = urlparse(url)
    if parsed_url.scheme not in {"http", "https"} or not parsed_url.netloc:
        raise HTTPException(status_code=422, detail="Informe uma URL válida começando com http:// ou https://.")

    try:
        with YoutubeDL({"quiet": True, "no_warnings": True, "noplaylist": True, "skip_download": True}) as ydl:
            info = ydl.extract_info(url, download=False)
        heights = sorted({
            int(video_format["height"])
            for video_format in (info or {}).get("formats", [])
            if video_format.get("vcodec") not in {None, "none"} and video_format.get("height")
        }, reverse=True)
        return {"heights": heights}
    except DownloadError as error:
        raise HTTPException(status_code=422, detail="Não foi possível identificar as qualidades deste vídeo.") from error
    except Exception as error:
        raise HTTPException(status_code=500, detail="Ocorreu um erro ao identificar as qualidades do vídeo.") from error


@app.post("/download")
def download_video(payload: DownloadRequest, background_tasks: BackgroundTasks) -> FileResponse:
    parsed_url = urlparse(payload.url.strip())
    if parsed_url.scheme not in {"http", "https"} or not parsed_url.netloc:
        raise HTTPException(status_code=422, detail="Informe uma URL válida começando com http:// ou https://.")

    max_height = _height_from_quality(payload.quality)
    format_selector = (
        "bestvideo+bestaudio/best"
        if max_height is None
        else (
            f"bestvideo[height={max_height}]+bestaudio/best[height={max_height}]"
            f"/bestvideo[height<={max_height}]+bestaudio/best[height<={max_height}]"
        )
    )
    temp_dir = tempfile.mkdtemp(prefix="yt-download-")
    output_template = os.path.join(temp_dir, "%(title).180B [%(id)s].%(ext)s")
    options = {
        "format": format_selector,
        "outtmpl": output_template,
        "merge_output_format": "mp4",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "restrictfilenames": True,
    }

    try:
        with YoutubeDL(options) as ydl:
            info = ydl.extract_info(payload.url.strip(), download=True)
            file_path = Path(info.get("filepath") or ydl.prepare_filename(info))

        if not file_path.is_file():
            candidates = [Path(path) for path in glob.glob(os.path.join(temp_dir, "*")) if not path.endswith(".part")]
            if not candidates:
                raise HTTPException(status_code=500, detail="O arquivo não foi encontrado após o download.")
            file_path = candidates[0]

        file_path = _ensure_compatible_mp4(file_path)
        filename = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", file_path.name)
        background_tasks.add_task(_remove_download, temp_dir)
        return FileResponse(
            path=file_path,
            filename=filename,
            media_type="video/mp4" if file_path.suffix.lower() == ".mp4" else "application/octet-stream",
            background=background_tasks,
        )
    except DownloadError as error:
        _remove_download(temp_dir)
        raise HTTPException(status_code=422, detail="Não foi possível baixar este vídeo. Confira o link e tente novamente.") from error
    except HTTPException:
        _remove_download(temp_dir)
        raise
    except Exception as error:
        _remove_download(temp_dir)
        raise HTTPException(status_code=500, detail="Ocorreu um erro ao preparar o vídeo.") from error


def _ensure_compatible_mp4(file_path: Path) -> Path:
    probe = subprocess.run(
        [
            "ffprobe",
            "-v", "error",
            "-show_entries", "stream=codec_type,codec_name",
            "-of", "json",
            str(file_path),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    streams = json.loads(probe.stdout).get("streams", [])
    video_codec = next((stream["codec_name"] for stream in streams if stream.get("codec_type") == "video"), None)
    audio_codec = next((stream["codec_name"] for stream in streams if stream.get("codec_type") == "audio"), None)

    if file_path.suffix.lower() == ".mp4" and video_codec == "h264" and audio_codec in {None, "aac"}:
        return file_path

    converted_path = file_path.with_name(f"{file_path.stem} [compat].mp4")
    command = ["ffmpeg", "-y", "-i", str(file_path), "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "0"]
    if video_codec == "h264":
        command.extend(["-c:v", "copy"])
    else:
        command.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"])
    if audio_codec == "aac":
        command.extend(["-c:a", "copy"])
    elif audio_codec:
        command.extend(["-c:a", "aac", "-b:a", "192k"])
    command.extend(["-movflags", "+faststart", str(converted_path)])
    subprocess.run(command, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    return converted_path


def _height_from_quality(quality: str) -> int | None:
    if quality == "best":
        return None
    match = re.fullmatch(r"([1-9]\d{0,4})p", quality)
    if not match:
        raise HTTPException(status_code=422, detail="Qualidade inválida.")
    return int(match.group(1))


def _remove_download(path: str) -> None:
    for item in Path(path).glob("*"):
        try:
            item.unlink(missing_ok=True)
        except OSError:
            pass
    try:
        Path(path).rmdir()
    except OSError:
        pass
