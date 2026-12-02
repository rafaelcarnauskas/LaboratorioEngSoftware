"""F6 etapa 2: busca com resumo, comunidade, autor e ordem por avaliação."""

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from app.db.migrar import ALEMBIC_INI


def _busca(amb, usuario=None, **params):
    r = amb.cliente.get("/api/v1/busca", params=params, headers=(usuario or amb.admin).headers)
    assert r.status_code == 200, r.text
    return r.json()


def _ids(amb, **params):
    return [v["id"] for v in _busca(amb, **params)]


def test_avaliar_muda_a_ordem_por_avaliacao(amb):
    for vid in ("v1", "v2", "v3"):
        amb.criar_video(vid, "tips")  # v3 é o mais recente
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bia = amb.cadastrar("Bia", "bia@teste.com")
    assert _ids(amb, ordem="rating") == ["v3", "v2", "v1"]  # ninguém avaliado: ordem do catálogo

    def avaliar(u, vid, nota):
        assert amb.cliente.put(f"/api/v1/videos/{vid}/avaliacao", json={"nota": nota}, headers=u.headers).status_code == 200

    avaliar(ana, "v1", 5)
    avaliar(ana, "v2", 3)
    assert _ids(amb, ordem="rating") == ["v1", "v2", "v3"]
    avaliar(bia, "v2", 5)
    avaliar(bia, "v1", 1)  # v1 = 3,0; v2 = 4,0
    resultado = _busca(amb, ordem="rating")
    assert [(v["id"], v["mediaAvaliacao"], v["totalAvaliacoes"]) for v in resultado] == [
        ("v2", 4.0, 2), ("v1", 3.0, 2), ("v3", None, 0)]
    amb.cliente.delete("/api/v1/videos/v2/avaliacao", headers=bia.headers)  # v2 volta a 3,0
    assert _ids(amb, ordem="rating")[:2] == ["v1", "v2"]  # empate em 3,0: mais avaliações primeiro


def test_resumo_comunidade_e_autor(amb):
    ana = amb.cadastrar("Ana Souza", "ana@teste.com")
    username = amb.cliente.get("/api/v1/usuarios/me", headers=ana.headers).json()["username"]
    amb.criar_video("p1", "tips", caption="Como estudar cálculo sem decorar", authorId=ana.id)
    amb.criar_video("p2", "cute", communityId="vida-de-pet", nicheId="rotina")
    amb.criar_video("p3", "tips")

    [p1] = _busca(amb, termo="decorar")  # o resumo também é buscável
    assert (p1["id"], p1["summary"], p1["authorId"], p1["creator"]) == (
        "p1", "Como estudar cálculo sem decorar", ana.id, username)
    assert _ids(amb, comunidade="vida-de-pet") == ["p2"]
    assert _ids(amb, comunidade="nao-existe") == []
    assert _ids(amb, autor=ana.id) == ["p1"]
    assert _ids(amb, autor=username.upper()) == ["p1"]  # username exato, sem diferenciar maiúsculas
    assert _ids(amb, autor=username[:-1]) == [] and _ids(amb, autor=username + "x") == []  # só exato
    assert _ids(amb, autor=ana.id, comunidade="vida-de-pet") == []
    assert amb.cliente.get("/api/v1/busca", params={"ordem": "invalida"}).status_code == 422


def test_busca_e_igual_para_todos_e_sem_dado_pessoal(amb):
    amb.criar_video("v1", "tips", caption="resumo")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bruno = amb.cadastrar("Bruno", "bruno@teste.com")
    amb.cliente.put("/api/v1/videos/v1/avaliacao", json={"nota": 4, "comentario": "segredo"}, headers=ana.headers)
    a, b = _busca(amb, ana), _busca(amb, bruno)
    assert a == b
    texto = amb.cliente.get("/api/v1/busca", headers=bruno.headers).text
    assert "segredo" not in texto and "objetivo" not in texto and "minhaAvaliacao" not in texto


def test_recomendado_traz_a_legenda(amb):
    amb.criar_video("v1", "tips", caption="Resumo do vídeo")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    [rec] = amb.cliente.get("/api/v1/historico/recomendados", headers=ana.headers).json()
    assert rec["caption"] == "Resumo do vídeo" == amb.cliente.get("/api/v1/videos/v1").json()["caption"]


def test_migration_da_busca_sobe_e_desce(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'bl.db').as_posix()}"
    monkeypatch.setenv("CHOOSEN_BUSCA_LISTAS_DATABASE_URL", url)
    config = Config(str(ALEMBIC_INI), ini_section="busca_listas")

    def colunas():
        engine = create_engine(url)
        try:
            return {c["name"] for c in inspect(engine).get_columns("indice_busca")}
        finally:
            engine.dispose()

    command.upgrade(config, "head")
    assert {"resumo", "autor_id", "media_avaliacao", "total_avaliacoes"} <= colunas()
    command.downgrade(config, "b0001")
    assert "resumo" not in colunas()
    command.upgrade(config, "head")
