"""F5 etapa 1: arquivo de mídia servido com Range, ``midias`` no vídeo e o script de geração."""

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from app.videos.modelo import VideoTabela

CONTEUDO = bytes(range(256)) * 40  # 10240 bytes "de vídeo"


@pytest.fixture
def midia(amb, tmp_path):
    pasta = tmp_path / "midia"
    amb.app.state.plataforma.videos.midia_dir = pasta
    amb.criar_video("v1", "sports", duracao=10)

    def gravar(video_id="v1", q=360, conteudo=CONTEUDO):
        destino = pasta / video_id / f"{q}.mp4"
        destino.parent.mkdir(parents=True, exist_ok=True)
        destino.write_bytes(conteudo)
        return destino

    return gravar


def test_serve_inteiro_e_por_range(amb, midia):
    midia()
    c = amb.cliente
    r = c.get("/api/v1/videos/v1/midia", params={"q": 360})
    assert r.status_code == 200 and r.content == CONTEUDO
    assert r.headers["content-type"] == "video/mp4" and r.headers["accept-ranges"] == "bytes"
    assert "content-disposition" not in r.headers

    r = c.get("/api/v1/videos/v1/midia", params={"q": 360}, headers={"Range": "bytes=100-199"})
    assert r.status_code == 206 and r.content == CONTEUDO[100:200]
    assert r.headers["content-range"] == f"bytes 100-199/{len(CONTEUDO)}"

    r = c.get("/api/v1/videos/v1/midia", params={"q": 360}, headers={"Range": f"bytes={len(CONTEUDO)}-"})
    assert r.status_code == 416


def test_download_vem_como_anexo(amb, midia):
    midia()
    r = amb.cliente.get("/api/v1/videos/v1/midia", params={"q": 360, "download": True})
    assert r.status_code == 200 and r.content == CONTEUDO
    assert r.headers["content-disposition"].startswith("attachment") and "v1-360p.mp4" in r.headers["content-disposition"]


def test_404_removido_rascunho_ausente_e_422_qualidade(amb, midia):
    c, h = amb.cliente, amb.admin.headers
    midia()
    assert c.get("/api/v1/videos/v1/midia", params={"q": 720}).status_code == 404  # sem arquivo
    assert c.get("/api/v1/videos/nao-existe/midia").status_code == 404
    assert c.get("/api/v1/videos/v1/midia", params={"q": 480}).status_code == 422

    amb.criar_video("v2", "sports")
    midia("v2")
    with amb.app.state.plataforma.videos._fabrica.begin() as sessao:
        sessao.get(VideoTabela, "v2").status = "rascunho"
    assert c.get("/api/v1/videos/v2/midia").status_code == 404

    assert c.delete("/api/v1/videos/v1", headers=h).status_code == 204
    assert c.get("/api/v1/videos/v1/midia").status_code == 404


def test_caminho_fica_dentro_da_pasta(amb, midia, tmp_path):
    from app.videos import midia as modulo

    midia()
    fora = tmp_path / "fora"
    fora.mkdir()
    (fora / "360.mp4").write_bytes(b"segredo")
    pasta = amb.app.state.plataforma.videos.midia_dir
    (pasta / "link").symlink_to(fora, target_is_directory=True)
    assert modulo.arquivo(pasta, "link", 360) is None  # symlink para fora da pasta
    assert modulo.arquivo(pasta, "..", 360) is None
    assert modulo.arquivo(pasta, "v1", 360) is not None


def test_midias_so_com_arquivo_presente_e_kbps_real(amb, midia):
    c = amb.cliente
    assert c.get("/api/v1/videos/v1").json()["midias"] == []
    midia(q=720)
    esperado = [{"q": 720, "url": "/api/v1/videos/v1/midia?q=720", "kbps": round(len(CONTEUDO) * 8 / 1000 / 10)}]
    assert c.get("/api/v1/videos/v1").json()["midias"] == esperado
    assert [v["midias"] for v in c.get("/api/v1/videos").json()] == [esperado]


def test_preflight_cors_aceita_range_e_expoe_cabecalhos(amb, midia):
    midia()
    origem = "http://localhost:5173"
    r = amb.cliente.options("/api/v1/videos/v1/midia", headers={
        "Origin": origem, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "range"})
    assert r.status_code == 200 and "range" in r.headers["access-control-allow-headers"].lower()
    r = amb.cliente.get("/api/v1/videos/v1/midia", headers={"Origin": origem, "Range": "bytes=0-9"})
    expostos = r.headers["access-control-expose-headers"].lower()
    assert r.status_code == 206 and all(h in expostos for h in ("content-range", "content-length", "accept-ranges"))


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="sem ffmpeg")
def test_script_gera_clipe_curto(tmp_path):
    script = Path(__file__).resolve().parents[1] / "scripts" / "gerar_midia.py"
    r = subprocess.run([sys.executable, str(script), "--duracao", "1", "--qualidades", "360", "--saida", str(tmp_path)],
                       capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr
    gerados = sorted(tmp_path.glob("*/360.mp4"))
    assert len(gerados) == 10 and all(g.stat().st_size > 0 for g in gerados)
    assert not list(tmp_path.glob("**/*.parcial.mp4"))
