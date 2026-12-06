"""Envio de vídeo pelo usuário: conversão com ffmpeg (na fila, fora do pedido), capa, autoria e permissões."""

import shutil
import subprocess
import time

import pytest

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="precisa de ffmpeg")

CAMPOS = {"title": "Meu treino", "caption": "Treino de hoje", "category": "sports",
          "communityId": "poli-usp", "nicheId": "basquete"}


def _clipe(pasta, altura=720, segundos=2):
    destino = pasta / f"clipe-{altura}.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"testsrc2=s={altura * 16 // 9}x{altura}:d={segundos}",
                    "-f", "lavfi", "-i", f"sine=d={segundos}", "-shortest", "-c:v", "libx264", "-c:a", "aac",
                    str(destino)], check=True)
    return destino


@pytest.fixture
def pasta(amb, tmp_path):
    midia = tmp_path / "midia"
    amb.app.state.plataforma.videos.midia_dir = midia
    return midia


def _enviar(amb, usuario, arquivo, **extra):
    with open(arquivo, "rb") as f:
        return amb.cliente.post("/api/v1/videos/enviar", data={**CAMPOS, **extra},
                                files={"arquivo": (arquivo.name, f, "video/mp4")},
                                headers=usuario.headers if usuario else {})


def _aguardar(amb, usuario, envio_id, prazo=60):
    """Consulta o envio até a conversão acabar, como a tela faz."""
    fim = time.monotonic() + prazo
    while time.monotonic() < fim:
        r = amb.cliente.get(f"/api/v1/videos/envios/{envio_id}", headers=usuario.headers)
        assert r.status_code == 200, r.text
        if r.json()["status"] != "processando":
            return r.json()
        time.sleep(0.1)
    raise AssertionError("a conversão não terminou")


def _publicar(amb, usuario, arquivo, **extra):
    r = _enviar(amb, usuario, arquivo, **extra)
    assert r.status_code == 202, r.text
    assert r.json()["status"] in ("processando", "pronto")
    envio = _aguardar(amb, usuario, r.json()["id"])
    assert envio["status"] == "pronto", envio
    assert envio["video"]["id"] == r.json()["id"]
    return envio["video"]


def _sobras(midia):
    return sorted(p.name for p in midia.iterdir()) if midia.exists() else []


def test_usuario_comum_publica_com_duracao_qualidades_e_capa(amb, pasta, tmp_path):
    ana = amb.cadastrar("Ana", "ana@teste.com")
    video = _publicar(amb, ana, _clipe(tmp_path))
    assert video["duration"] == 2 and video["title"] == "Meu treino" and video["category"] == "sports"
    assert [m["q"] for m in video["midias"]] == [360, 720]
    assert video["image"] == f"/api/v1/videos/{video['id']}/capa"
    assert _sobras(pasta) == [video["id"]]  # nada provisório sobrou

    shutil.rmtree(pasta)  # o banco tem a cópia oficial: deploy/servidor que dorme não perde nada
    capa = amb.cliente.get(video["image"])
    assert capa.status_code == 200 and capa.headers["content-type"] == "image/jpeg"
    assert amb.cliente.get(video["midias"][0]["url"]).status_code == 200

    assert video["id"] in [v["id"] for v in amb.cliente.get("/api/v1/videos").json()]
    meus = amb.cliente.get("/api/v1/videos/meus", headers=ana.headers).json()
    assert [v["id"] for v in meus] == [video["id"]]
    assert amb.cliente.get("/api/v1/videos/meus", headers=amb.admin.headers).json() == []


def test_origem_baixa_nao_gera_720(amb, pasta, tmp_path):
    ana = amb.cadastrar("Ana", "ana@teste.com")
    video = _publicar(amb, ana, _clipe(tmp_path, altura=360))
    assert [m["q"] for m in video["midias"]] == [360]


def test_arquivo_invalido_e_comunidade_errada_nao_deixam_sobra(amb, pasta, tmp_path):
    ana = amb.cadastrar("Ana", "ana@teste.com")
    falso = tmp_path / "falso.mp4"
    falso.write_bytes(b"isto nao e video")
    r = _enviar(amb, ana, falso)
    assert r.status_code == 422 and "vídeo válido" in r.text
    r = _enviar(amb, ana, _clipe(tmp_path), communityId="nao-existe")
    assert r.status_code == 422 and "communityId" in r.text
    assert _sobras(pasta) == []
    assert amb.cliente.get("/api/v1/videos/meus", headers=ana.headers).json() == []


def test_exige_login_arquivo_e_respeita_teto(amb, pasta, tmp_path, monkeypatch):
    clipe = _clipe(tmp_path)
    assert _enviar(amb, None, clipe).status_code == 401
    ana = amb.cadastrar("Ana", "ana@teste.com")
    sem_arquivo = amb.cliente.post("/api/v1/videos/enviar", data=CAMPOS, files={"x": ("a.txt", b"x")},
                                   headers=ana.headers)
    assert sem_arquivo.status_code == 422
    import app.videos.api as api
    monkeypatch.setattr(api, "MAX_ENVIO_BYTES", 1000)
    assert _enviar(amb, ana, clipe).status_code == 413
    assert _sobras(pasta) == []


def test_so_autor_ou_admin_edita_e_remove(amb, pasta, tmp_path):
    ana, bia = amb.cadastrar("Ana", "ana@teste.com"), amb.cadastrar("Bia", "bia@teste.com")
    video = _publicar(amb, ana, _clipe(tmp_path))
    url = f"/api/v1/videos/{video['id']}"
    c = amb.cliente

    assert c.patch(url, json={"title": "Roubado"}, headers=bia.headers).status_code == 403
    assert c.delete(url, headers=bia.headers).status_code == 403

    # O autor edita o texto, mas não troca autor nem duração (vêm do envio).
    r = c.patch(url, json={"title": "Treino editado", "authorId": bia.id, "duration": 999}, headers=ana.headers)
    assert r.status_code == 200, r.text
    assert r.json()["title"] == "Treino editado" and r.json()["duration"] == 2
    assert [v["id"] for v in c.get("/api/v1/videos/meus", headers=ana.headers).json()] == [video["id"]]

    assert c.delete(url, headers=ana.headers).status_code == 204
    assert c.get(url).status_code == 404 and c.get(video["image"]).status_code == 404
    assert _sobras(pasta) == []  # cache e cópia no banco apagados
    assert c.delete(url, headers=amb.admin.headers).status_code == 404


def test_responde_antes_de_converter_e_so_o_autor_consulta(amb, pasta, tmp_path, monkeypatch):
    # Converter é lento no servidor; o pedido volta já, com o envio "processando".
    import threading
    from app.videos import midia
    liberar, original = threading.Event(), midia.converter
    monkeypatch.setattr(midia, "converter", lambda *a: (liberar.wait(10), original(*a)))
    ana, bia = amb.cadastrar("Ana", "ana@teste.com"), amb.cadastrar("Bia", "bia@teste.com")

    r = _enviar(amb, ana, _clipe(tmp_path))
    assert r.status_code == 202 and r.json()["status"] == "processando", r.text
    url = f"/api/v1/videos/envios/{r.json()['id']}"
    assert amb.cliente.get(url, headers=ana.headers).json()["status"] == "processando"
    assert amb.cliente.get(url, headers=bia.headers).status_code == 404
    assert r.json()["id"] not in [v["id"] for v in amb.cliente.get("/api/v1/videos").json()]

    liberar.set()
    assert _aguardar(amb, ana, r.json()["id"])["status"] == "pronto"
    assert r.json()["id"] in [v["id"] for v in amb.cliente.get("/api/v1/videos").json()]
    # Servidor reiniciado (fila na memória) ou id inventado: 404 com o que fazer.
    perdido = amb.cliente.get("/api/v1/videos/envios/nao-existe", headers=ana.headers)
    assert perdido.status_code == 404 and "envie de novo" in perdido.text


def test_falha_na_conversao_vira_falhou_sem_sobras(amb, pasta, tmp_path, monkeypatch):
    from app.videos import midia
    def quebrar(*_):
        raise midia.MidiaInvalidaError("Não foi possível converter o vídeo.")
    monkeypatch.setattr(midia, "converter", quebrar)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    r = _enviar(amb, ana, _clipe(tmp_path))
    assert r.status_code == 202, r.text
    envio = _aguardar(amb, ana, r.json()["id"])
    assert envio["status"] == "falhou" and "converter" in envio["erro"] and envio["video"] is None
    assert _sobras(pasta) == []
    assert amb.cliente.get("/api/v1/videos/meus", headers=ana.headers).json() == []
