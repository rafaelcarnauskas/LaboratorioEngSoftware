"""Arquivos de mídia dos vídeos: ``<MIDIA_DIR>/<video_id>/{360,720}.mp4`` e ``capa.jpg``.

Vêm do envio do usuário (:func:`converter`, com ffmpeg). A cópia oficial fica no banco
(``arquivo_midia``); a pasta é cache, refeita do banco quando some (deploy, servidor que dorme). Só id válido e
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


def midias(tamanhos: dict[str, int], video_id: str, duracao_segundos: int) -> list[dict]:
    """Qualidades com arquivo (``{nome: bytes}``); kbps real = tamanho ÷ duração."""
    resultado = []
    for q in QUALIDADES:
        tamanho = tamanhos.get(f"{q}.mp4")
        if tamanho is not None:
            kbps = round(tamanho * 8 / 1000 / max(duracao_segundos, 1))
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


# Acima disto o 720p é recodificado mesmo já estando em 720p: cópia guardada no banco não pode pesar demais.
LIMITE_COPIA_KBPS = 3000


def _info(origem: Path) -> str:
    return subprocess.run([_exe(), "-hide_banner", "-i", str(origem)],
                          capture_output=True, text=True, timeout=60).stderr


def sondar(origem: Path) -> tuple[int, int]:
    """(duração em segundos, lado menor) do vídeo; MidiaInvalidaError se não houver faixa de vídeo.

    O lado menor é o que dá nome à qualidade: um vídeo de celular em pé (1080x1920) é "1080p",
    e o 720p dele tem 720x1280. Medir a altura fazia o "720p" em pé sair com 405x720."""
    saida = _info(origem)
    duracao = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", saida)
    video = re.search(r"Stream #.*?Video:.*?, (\d{2,5})x(\d{2,5})", saida)
    if not duracao or not video:
        raise MidiaInvalidaError("O arquivo não é um vídeo válido.")
    h, m, seg = duracao.groups()
    segundos = round(int(h) * 3600 + int(m) * 60 + float(seg))
    if segundos < 1:
        raise MidiaInvalidaError("O vídeo precisa ter pelo menos 1 segundo.")
    return segundos, min(int(video.group(1)), int(video.group(2)))


def _lado_menor(q: int) -> str:
    """Filtro que leva o lado menor a ``q`` e mantém a proporção (em pé ou deitado).

    O ffmpeg já gira o vídeo de celular antes do filtro, então ``iw``/``ih`` são os de exibição."""
    return f"scale='if(gt(iw,ih),-2,{q})':'if(gt(iw,ih),{q},-2)'"


def copiavel(origem: Path, q: int) -> bool:
    """A origem já é a qualidade ``q`` pronta para o navegador (H.264 yuv420p, bitrate moderado)?

    Aí ela é só copiada, sem recodificar: no plano grátis do Render (0,1 CPU) recodificar 5 min de vídeo
    leva meia hora; copiar leva segundos."""
    saida = _info(origem)
    video = re.search(r"Stream #.*?Video: h264[ ,(].*?, yuv420p[,(].*?, (\d{2,5})x(\d{2,5})(.*)", saida)
    if not video or min(int(video.group(1)), int(video.group(2))) != q:
        return False
    kbps = re.search(r", (\d+) kb/s", video.group(3)) or re.search(r"bitrate: (\d+) kb/s", saida)
    return kbps is not None and int(kbps.group(1)) <= LIMITE_COPIA_KBPS


def _copiar(origem: Path, saida: Path) -> None:
    """Só remonta o MP4 (moov no início); o áudio vira AAC se ainda não for."""
    aac = re.search(r"Stream #.*?Audio: aac[ ,(]", _info(origem)) is not None
    _ffmpeg(["-i", str(origem), "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy",
             *(["-c:a", "copy"] if aac else ["-c:a", "aac", "-b:a", "96k"]),
             "-movflags", "+faststart", str(saida)])


def converter(origem: Path, destino: Path, lado_menor: int, duracao: int) -> None:
    """Gera em ``destino`` o 360p (sempre), o 720p (se a origem tiver ao menos 720 no lado menor) e a capa.

    A qualidade que a origem já tem (ver :func:`copiavel`) é copiada em vez de recodificada."""
    destino.mkdir(parents=True, exist_ok=True)
    for q in QUALIDADES:
        if q != QUALIDADES[0] and lado_menor < q:
            continue
        if lado_menor == q and copiavel(origem, q):
            _copiar(origem, destino / f"{q}.mp4")
            continue
        # -threads 2: no plano grátis do Render (512 MB) o x264 com todas as threads pode estourar a memória.
        _ffmpeg(["-i", str(origem), "-vf", _lado_menor(q), "-c:v", "libx264", "-preset", "veryfast",
                 "-crf", "23", "-threads", "2", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart",
                 str(destino / f"{q}.mp4")])
    _ffmpeg(["-ss", str(min(1, duracao / 2)), "-i", str(origem), "-frames:v", "1", "-vf", _lado_menor(480),
             str(destino / "capa.jpg")])


def _ffmpeg(argumentos: list[str]) -> None:
    r = subprocess.run([_exe(), "-y", "-v", "error", *argumentos], capture_output=True, text=True)
    if r.returncode != 0:
        raise MidiaInvalidaError("Não foi possível converter o vídeo.")
