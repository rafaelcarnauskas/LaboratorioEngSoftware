"""Arquivos de mídia dos vídeos (F5): ``<MIDIA_DIR>/<video_id>/<q>.mp4``.

Gerados por ``scripts/gerar_midia.py``; não vão para o git. Só id válido e
qualidade conhecida viram caminho, e o caminho final tem de ficar dentro da pasta.
"""

from __future__ import annotations

import re
from pathlib import Path

QUALIDADES = (360, 720)
_ID_VALIDO = re.compile(r"^[A-Za-z0-9_-]{1,80}$")  # o mesmo da gestão de vídeos


def arquivo(pasta: Path, video_id: str, q: int) -> Path | None:
    if q not in QUALIDADES or not _ID_VALIDO.match(video_id):
        return None
    base = pasta.resolve()
    caminho = (base / video_id / f"{q}.mp4").resolve()
    if not caminho.is_relative_to(base) or not caminho.is_file():
        return None
    return caminho


def midias(pasta: Path, video_id: str, duracao_segundos: int) -> list[dict]:
    """Qualidades com arquivo no disco; kbps real = tamanho ÷ duração."""
    resultado = []
    for q in QUALIDADES:
        caminho = arquivo(pasta, video_id, q)
        if caminho is not None:
            kbps = round(caminho.stat().st_size * 8 / 1000 / max(duracao_segundos, 1))
            resultado.append({"q": q, "url": f"/api/v1/videos/{video_id}/midia?q={q}", "kbps": kbps})
    return resultado
