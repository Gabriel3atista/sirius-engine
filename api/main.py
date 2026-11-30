from __future__ import annotations

import glob
import json
import os
import re
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from yt_dlp import YoutubeDL
from yt_dlp.utils import DownloadError

app = FastAPI(title="Video Downloader API")
_download_progress: dict[str, dict[str, str | int]] = {}
_download_progress_lock = threading.Lock()

class DownloadRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)
    quality: str = "best"
    output_format: Literal["mp4", "mp3"] = "mp4"
    audio_quality: Literal["128", "192", "256", "320"] = "192"
    download_id: str = Field(min_length=1, max_length=80)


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

    if payload.output_format == "mp3":
        format_selector = "bestaudio/best"
    else:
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

    def set_progress(progress: int, stage: str) -> None:
        with _download_progress_lock:
            _download_progress[payload.download_id] = {"progress": progress, "stage": stage}

    set_progress(0, "Iniciando download")
    downloaded_by_format: dict[str, int] = {}
    finished_formats: set[str] = set()

    def progress_hook(data: dict) -> None:
        info = data.get("info_dict") or {}
        format_key = str(info.get("format_id") or data.get("filename") or "download")
        if data.get("status") == "downloading":
            total = data.get("total_bytes") or data.get("total_bytes_estimate")
            downloaded = data.get("downloaded_bytes", 0)
            downloaded_by_format[format_key] = int(downloaded)
            requested_formats = info.get("requested_formats") or []
            expected = {
                str(item.get("format_id")): item.get("filesize") or item.get("filesize_approx")
                for item in requested_formats
                if item.get("format_id") and (item.get("filesize") or item.get("filesize_approx"))
            }
            if expected and len(expected) == len(requested_formats):
                total = sum(int(size) for size in expected.values())
                downloaded = sum(downloaded_by_format.get(key, 0) for key in expected)
            if total:
                # yt-dlp may download separate audio/video streams; keep the
                # overall indicator monotonic across its progress hooks.
                percent = min(85, max(0, int(downloaded / total * 85)))
                with _download_progress_lock:
                    current = _download_progress.get(payload.download_id, {"progress": 0, "stage": "Baixando vídeo"})
                    _download_progress[payload.download_id] = {
                        "progress": max(int(current["progress"]), percent),
                        "stage": "Baixando vídeo",
                    }
        elif data.get("status") == "finished":
            finished_formats.add(format_key)
            requested_formats = info.get("requested_formats") or []
            requested_keys = {str(item.get("format_id")) for item in requested_formats if item.get("format_id")}
            if not requested_keys or requested_keys.issubset(finished_formats):
                set_progress(85, "Preparando arquivo")

    options: dict[str, object] = {
        "format": format_selector,
        "outtmpl": output_template,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "restrictfilenames": True,
        "progress_hooks": [progress_hook],
    }
    if payload.output_format == "mp3":
        options["postprocessors"] = [{
            "key": "FFmpegExtractAudio",
            "preferredcodec": "mp3",
            "preferredquality": payload.audio_quality,
        }]
    else:
        options["merge_output_format"] = "mp4"

    try:
        with YoutubeDL(options) as ydl:
            info = ydl.extract_info(payload.url.strip(), download=True)
            file_path = Path(info.get("filepath") or ydl.prepare_filename(info))

        if payload.output_format == "mp3" and (not file_path.is_file() or file_path.suffix.lower() != ".mp3"):
            candidates = [Path(path) for path in glob.glob(os.path.join(temp_dir, "*.mp3"))]
            if not candidates:
                candidates = [
                    Path(path)
                    for path in glob.glob(os.path.join(temp_dir, "*"))
                    if not path.endswith(".part") and Path(path).suffix.lower() == ".mp3"
                ]
            if not candidates:
                raise HTTPException(status_code=500, detail="O arquivo MP3 não foi encontrado após a conversão.")
            file_path = candidates[0]
        elif not file_path.is_file():
            candidates = [Path(path) for path in glob.glob(os.path.join(temp_dir, "*")) if not path.endswith(".part")]
            if not candidates:
                raise HTTPException(status_code=500, detail="O arquivo não foi encontrado após o download.")
            file_path = candidates[0]

        if payload.output_format == "mp4":
            file_path = _ensure_compatible_mp4(file_path)
        set_progress(90, "Enviando arquivo")
        filename = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", file_path.name)
        background_tasks.add_task(_remove_download, temp_dir)
        background_tasks.add_task(_clear_download_progress, payload.download_id)
        return FileResponse(
            path=file_path,
            filename=filename,
            media_type="video/mp4" if payload.output_format == "mp4" else "audio/mpeg",
            background=background_tasks,
        )
    except DownloadError as error:
        set_progress(0, "Erro")
        _schedule_progress_cleanup(payload.download_id)
        _remove_download(temp_dir)
        raise HTTPException(status_code=422, detail="Não foi possível baixar este vídeo. Confira o link e tente novamente.") from error
    except HTTPException:
        set_progress(0, "Erro")
        _schedule_progress_cleanup(payload.download_id)
        _remove_download(temp_dir)
        raise
    except Exception as error:
        set_progress(0, "Erro")
        _schedule_progress_cleanup(payload.download_id)
        _remove_download(temp_dir)
        raise HTTPException(status_code=500, detail="Ocorreu um erro ao preparar o vídeo.") from error


@app.get("/download-progress/{download_id}")
def get_download_progress(download_id: str) -> dict[str, str | int]:
    with _download_progress_lock:
        progress = _download_progress.get(download_id)
    if progress is None:
        raise HTTPException(status_code=404, detail="Download não encontrado.")
    return progress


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


def _clear_download_progress(download_id: str) -> None:
    with _download_progress_lock:
        _download_progress.pop(download_id, None)


def _schedule_progress_cleanup(download_id: str) -> None:
    timer = threading.Timer(300, _clear_download_progress, args=(download_id,))
    timer.daemon = True
    timer.start()
