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


def test_origem_ja_em_720p_e_copiada_sem_recodificar(tmp_path, monkeypatch):
    # Vídeo já exportado em 720p (H.264, bitrate moderado): o 720p é a própria origem; só o 360p é recodificado.
    origem = tmp_path / "pronto.mp4"
    subprocess.run([midia._exe(), "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=10:duration=2",
                    "-f", "lavfi", "-i", "sine=duration=2", "-shortest", "-c:v", "libx264", "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p", "-b:v", "800k", "-c:a", "aac", str(origem)], check=True)
    chamadas, original = [], midia._ffmpeg
    monkeypatch.setattr(midia, "_ffmpeg", lambda args: (chamadas.append(args), original(args)))

    duracao, lado_menor = midia.sondar(origem)
    assert midia.copiavel(origem, 720)
    midia.converter(origem, tmp_path / "saida", lado_menor, duracao)

    copia = next(a for a in chamadas if a[-1].endswith("720.mp4"))
    assert copia[copia.index("-c:v") + 1] == "copy" and copia[copia.index("-c:a") + 1] == "copy"
    assert "libx264" in next(a for a in chamadas if a[-1].endswith("360.mp4"))
    assert _dimensoes(tmp_path / "saida" / "720.mp4") == ("720", "1280")
    assert _dimensoes(tmp_path / "saida" / "360.mp4") == ("360", "640")


def test_so_copia_h264_no_tamanho_certo_e_sem_bitrate_alto(tmp_path, monkeypatch):
    def info(linha_video, geral="bitrate: 2000 kb/s"):
        monkeypatch.setattr(midia, "_info", lambda _o: (
            f"  Duration: 00:05:10.00, start: 0.000000, {geral}\n"
            f"  Stream #0:0[0x1](und): Video: {linha_video}\n"
            "  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s\n"))
        return midia.copiavel(tmp_path / "x.mp4", 720)

    pronto = "h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 720x1280 [SAR 1:1 DAR 9:16], 2500 kb/s, 30 fps"
    assert info(pronto)
    assert info(pronto.replace("720x1280", "1280x720"))  # deitado
    assert not info(pronto.replace("2500 kb/s", "6000 kb/s"))  # pesado demais para guardar no banco
    assert not info(pronto.replace("720x1280", "1080x1920"))  # precisa reduzir
    assert not info(pronto.replace("h264 (High)", "hevc (Main)"))  # iPhone em HEVC: o navegador nem sempre toca
    assert not info(pronto.replace("yuv420p", "yuv420p10le"))
    assert info(pronto.replace(", 2500 kb/s", ""))  # sem bitrate da faixa, vale o geral (2000)
    assert not info(pronto.replace(", 2500 kb/s", ""), geral="bitrate: 9000 kb/s")
