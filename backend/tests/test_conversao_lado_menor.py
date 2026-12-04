"""Qualidade pelo lado menor: vídeo em pé de 1080x1920 vira 720x1280 e 360x640 (não 405x720)."""

import re
import subprocess

from app.videos import midia


def _dimensoes(arquivo):
    saida = subprocess.run([midia._exe(), "-hide_banner", "-i", str(arquivo)], capture_output=True, text=True).stderr
    return re.search(r"Video:.*?, (\d+)x(\d+)", saida).groups()


def test_video_em_pe_mantem_720_no_lado_menor(tmp_path):
    origem = tmp_path / "em_pe.mp4"
    subprocess.run([midia._exe(), "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=10:duration=1",
                    "-c:v", "libx264", "-preset", "ultrafast", str(origem)], check=True)
    duracao, lado_menor = midia.sondar(origem)
    assert (duracao, lado_menor) == (1, 1080)

    midia.converter(origem, tmp_path / "saida", lado_menor, duracao)
    assert _dimensoes(tmp_path / "saida" / "720.mp4") == ("720", "1280")
    assert _dimensoes(tmp_path / "saida" / "360.mp4") == ("360", "640")
    assert _dimensoes(tmp_path / "saida" / "capa.jpg") == ("480", "854")
