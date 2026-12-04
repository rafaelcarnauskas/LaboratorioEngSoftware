"""GET /comunidades/minhas e a contagem de membros na resposta de participar/sair."""

from datetime import datetime


def test_minhas_exige_usuario(amb):
    assert amb.cliente.get("/api/v1/comunidades/minhas").status_code == 401


def test_minhas_vazia_para_quem_nao_participa(amb):
    ana = amb.cadastrar("Ana", "ana@teste.com")
    r = amb.cliente.get("/api/v1/comunidades/minhas", headers=ana.headers)
    assert r.status_code == 200, r.text
    assert r.json() == []


def test_minhas_depois_de_participar_e_de_sair(amb):
    c = amb.cliente
    ana = amb.cadastrar("Ana", "ana@teste.com")
    assert c.post("/api/v1/comunidades/poli-usp/participar", headers=ana.headers).status_code == 200
    assert c.post("/api/v1/comunidades/vida-de-pet/participar", headers=ana.headers).status_code == 200

    corpo = c.get("/api/v1/comunidades/minhas", headers=ana.headers).json()
    assert {p["comunidade_id"] for p in corpo} == {"poli-usp", "vida-de-pet"}
    for p in corpo:
        assert datetime.fromisoformat(p["entrou_em"].replace("Z", "+00:00")).tzinfo is not None

    # A participação de Ana não aparece para outro usuário.
    bia = amb.cadastrar("Bia", "bia@teste.com")
    assert c.get("/api/v1/comunidades/minhas", headers=bia.headers).json() == []

    assert c.delete("/api/v1/comunidades/poli-usp/participar", headers=ana.headers).status_code == 200
    corpo = c.get("/api/v1/comunidades/minhas", headers=ana.headers).json()
    assert [p["comunidade_id"] for p in corpo] == ["vida-de-pet"]


def test_participar_e_sair_devolvem_a_contagem_atual(amb):
    c = amb.cliente
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bia = amb.cadastrar("Bia", "bia@teste.com")

    r = c.post("/api/v1/comunidades/poli-usp/participar", headers=ana.headers)
    assert r.status_code == 200, r.text
    assert r.json()["quantidade_membros"] == 1 and r.json()["participou_agora"] is True

    r = c.post("/api/v1/comunidades/poli-usp/participar", headers=bia.headers)
    assert r.json()["quantidade_membros"] == 2

    # Repetir não conta de novo.
    r = c.post("/api/v1/comunidades/poli-usp/participar", headers=bia.headers)
    assert r.json()["quantidade_membros"] == 2 and r.json()["participou_agora"] is False

    r = c.delete("/api/v1/comunidades/poli-usp/participar", headers=ana.headers)
    assert r.status_code == 200, r.text
    assert r.json()["quantidade_membros"] == 1

    # Sair de novo mantém a contagem.
    r = c.delete("/api/v1/comunidades/poli-usp/participar", headers=ana.headers)
    assert r.json()["quantidade_membros"] == 1
    assert c.get("/api/v1/comunidades/poli-usp", headers=bia.headers).json()["quantidade_membros"] == 1
