"""Arquivos de mídia dos vídeos: ``<MIDIA_DIR>/<video_id>/{360,720}.mp4`` e ``capa.jpg``.

Vêm do envio do usuário (:func:`converter`, com ffmpeg); não vão para o git. Só id válido e
qualidade conhecida viram caminho, e o caminho final tem de ficar dentro da pasta.
"""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

QUALIDADES = (360, 720)
_ID_VALIDO = re.compile(r"^[A-Za-z0-9_-]{1,80}$")  # o mesmo da gestão de vídeos


def _dentro(pasta: Path, video_id: str, nome: str) -> Path | None:
    if not _ID_VALIDO.match(video_id):
        return None
    base = pasta.resolve()
    caminho = (base / video_id / nome).resolve()
    if not caminho.is_relative_to(base) or not caminho.is_file():
        return None
    return caminho


def arquivo(pasta: Path, video_id: str, q: int) -> Path | None:
    return _dentro(pasta, video_id, f"{q}.mp4") if q in QUALIDADES else None


def capa(pasta: Path, video_id: str) -> Path | None:
    return _dentro(pasta, video_id, "capa.jpg")


def midias(pasta: Path, video_id: str, duracao_segundos: int) -> list[dict]:
    """Qualidades com arquivo no disco; kbps real = tamanho ÷ duração."""
    resultado = []
    for q in QUALIDADES:
        caminho = arquivo(pasta, video_id, q)
        if caminho is not None:
            kbps = round(caminho.stat().st_size * 8 / 1000 / max(duracao_segundos, 1))
            resultado.append({"q": q, "url": f"/api/v1/videos/{video_id}/midia?q={q}", "kbps": kbps})
    return resultado


class MidiaInvalidaError(ValueError):
    """O arquivo enviado não é um vídeo que o ffmpeg consiga ler."""


def _exe() -> str:
    # ffmpeg do sistema; sem ele (Render grátis), o binário que vem no pacote imageio-ffmpeg.
    if exe := shutil.which("ffmpeg"):
        return exe
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def sondar(origem: Path) -> tuple[int, int]:
    """(duração em segundos, altura) do vídeo; MidiaInvalidaError se não houver faixa de vídeo."""
    saida = subprocess.run([_exe(), "-hide_banner", "-i", str(origem)],
                           capture_output=True, text=True, timeout=60).stderr
    duracao = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", saida)
    video = re.search(r"Stream #.*?Video:.*?, (\d{2,5})x(\d{2,5})", saida)
    if not duracao or not video:
        raise MidiaInvalidaError("O arquivo não é um vídeo válido.")
    h, m, seg = duracao.groups()
    segundos = round(int(h) * 3600 + int(m) * 60 + float(seg))
    if segundos < 1:
        raise MidiaInvalidaError("O vídeo precisa ter pelo menos 1 segundo.")
    return segundos, int(video.group(2))


def converter(origem: Path, destino: Path, altura: int, duracao: int) -> None:
    """Gera em ``destino`` o 360p (sempre), o 720p (se a origem tiver ao menos 720 linhas) e a capa."""
    destino.mkdir(parents=True, exist_ok=True)
    for q in QUALIDADES:
        if q != QUALIDADES[0] and altura < q:
            continue
        _ffmpeg(["-i", str(origem), "-vf", f"scale=-2:{q}", "-c:v", "libx264", "-preset", "veryfast",
                 "-crf", "26", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(destino / f"{q}.mp4")])
    _ffmpeg(["-ss", str(min(1, duracao / 2)), "-i", str(origem), "-frames:v", "1", "-vf", "scale=-2:480",
             str(destino / "capa.jpg")])


def _ffmpeg(argumentos: list[str]) -> None:
    r = subprocess.run([_exe(), "-y", "-v", "error", *argumentos], capture_output=True, text=True)
    if r.returncode != 0:
        raise MidiaInvalidaError("Não foi possível converter o vídeo.")
