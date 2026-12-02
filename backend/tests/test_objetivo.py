"""F6 etapa 1: objetivo do usuário (identificador de negócio) e seus efeitos."""

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from app.db.migrar import ALEMBIC_INI
from app.infraestrutura.catalogo import USUARIO_PUBLICO
from conftest import SENHA, Usuario


def _cadastrar(amb, nome, email, objetivo=None):
    corpo = {"name": nome, "email": email, "password": SENHA}
    if objetivo is not None:
        corpo["objective"] = objetivo
    r = amb.cliente.post("/api/v1/auth/cadastro", json=corpo)
    assert r.status_code == 201, r.text
    return Usuario(r.json()["user"]["id"], {"Authorization": f"Bearer {r.json()['token']}"}), r.json()["user"]


def _publico(amb, usuario):
    return amb.app.state.plataforma.clientes["historico"].obter(USUARIO_PUBLICO, usuario.id)


def _perfil(amb, usuario):
    return amb.cliente.get("/api/v1/usuarios/me", headers=usuario.headers).json()


def _editar(amb, usuario, **extra):
    p = _perfil(amb, usuario)
    corpo = {"name": p["name"], "username": p["username"], "description": p["description"], "photo": p["photo"], **extra}
    return amb.cliente.patch("/api/v1/usuarios/me", json=corpo, headers=usuario.headers)


def _recomendados(amb, usuario):
    return [v["id"] for v in amb.cliente.get("/api/v1/historico/recomendados", headers=usuario.headers).json()]


def test_cadastro_e_patch_do_objetivo(amb):
    ana, user = _cadastrar(amb, "Ana", "ana@teste.com", "aprender")
    assert user["objective"] == "aprender" and _perfil(amb, ana)["objective"] == "aprender"
    assert _publico(amb, ana)["objetivo"] == "aprender"

    bia, user = _cadastrar(amb, "Bia", "bia@teste.com")  # API: opcional
    assert user["objective"] is None
    r = amb.cliente.post("/api/v1/auth/cadastro", json={"name": "X", "email": "x@teste.com", "password": SENHA,
                                                        "objective": "ganhar-dinheiro"})
    assert r.status_code == 422

    assert _editar(amb, bia, objective="foco").json()["objective"] == "foco"
    assert _publico(amb, bia)["objetivo"] == "foco"
    assert _editar(amb, bia).json()["objective"] == "foco"  # ausente: mantém
    assert _editar(amb, bia, objective=None).json()["objective"] is None  # null: limpa
    assert _editar(amb, bia, objective="outro").status_code == 422


def test_objetivo_nao_aparece_para_os_outros(amb):
    ana, _ = _cadastrar(amb, "Ana", "ana@teste.com", "aprender")
    amb.criar_video("t1", "tips", authorId=ana.id)
    c = amb.cliente
    for caminho in ("/api/v1/videos", "/api/v1/videos/t1", "/api/v1/historico/recomendados", "/api/v1/busca"):
        texto = c.get(caminho, headers=amb.admin.headers).text
        assert "objetivo" not in texto and "objective" not in texto and "aprender" not in texto, caminho


def test_partida_a_frio_segue_o_objetivo(amb):
    for vid, cat in [("h1", "humor"), ("t1", "tips"), ("s1", "sports"), ("k1", "technology")]:
        amb.criar_video(vid, cat)  # criados em ordem: k1 é o mais recente
    ana, _ = _cadastrar(amb, "Ana", "ana@teste.com", "aprender")
    bruno, _ = _cadastrar(amb, "Bruno", "bruno@teste.com", "entreter")
    sem, _ = _cadastrar(amb, "Sem", "sem@teste.com")
    assert _recomendados(amb, ana) == ["k1", "t1", "s1", "h1"]
    assert _recomendados(amb, bruno) == ["s1", "h1", "k1", "t1"]
    assert _recomendados(amb, sem) == ["k1", "s1", "t1", "h1"]  # sem objetivo: só recência


def test_mesmo_historico_objetivos_diferentes_ordens_diferentes(amb):
    for vid, cat in [("c1", "cute"), ("c2", "cute"), ("h1", "humor"), ("t1", "tips"), ("k1", "technology")]:
        amb.criar_video(vid, cat)
    ana, _ = _cadastrar(amb, "Ana", "ana@teste.com", "aprender")
    bruno, _ = _cadastrar(amb, "Bruno", "bruno@teste.com", "entreter")
    for u in (ana, bruno):
        amb.assistir(u, "c1", 300)  # cute com 3 pontos lidera para os dois
    assert _recomendados(amb, ana) == ["c2", "k1", "t1", "h1"]
    assert _recomendados(amb, bruno) == ["c2", "h1", "k1", "t1"]


def test_foco_curtos_primeiro_e_limite_padrao_de_30(amb):
    amb.criar_video("longo", "tips", duracao=300)
    amb.criar_video("curto", "tips", duracao=45)
    amb.criar_video("novo", "tips", duracao=120)
    foco, _ = _cadastrar(amb, "Foco", "foco@teste.com", "foco")
    outro, _ = _cadastrar(amb, "Outro", "outro@teste.com", "aprender")
    assert _recomendados(amb, foco) == ["curto", "novo", "longo"]
    assert _recomendados(amb, outro) == ["novo", "curto", "longo"]

    c = amb.cliente
    assert c.get("/api/v1/tempo/preferencias", headers=foco.headers).json()["dailyLimit"] == 30
    assert c.get("/api/v1/tempo/resumo", headers=foco.headers).json()["dailyLimit"] == 30
    assert c.get("/api/v1/tempo/preferencias", headers=outro.headers).json()["dailyLimit"] == 60
    lembretes = {"bedtime": True, "screenTime": True, "weekly": False}
    assert c.put("/api/v1/tempo/preferencias", json={"dailyLimit": 60, "reminders": lembretes},
                 headers=foco.headers).status_code == 200
    assert c.get("/api/v1/tempo/preferencias", headers=foco.headers).json()["dailyLimit"] == 60  # salvo vence


def test_republicacao_leva_o_objetivo(amb):
    from app.autenticacao.mensagens import conteudo_usuario
    from app.autenticacao.modelo import Usuario as UsuarioTabela

    ana, _ = _cadastrar(amb, "Ana", "ana@teste.com", "aprender")
    with amb.app.state.session_local() as db:
        assert conteudo_usuario(db.get(UsuarioTabela, ana.id))["objetivo"] == "aprender"


def test_migrations_do_objetivo_sobem_e_descem(tmp_path, monkeypatch):
    def tabela(url, nome):
        engine = create_engine(url)
        try:
            return {c["name"] for c in inspect(engine).get_columns(nome)}
        finally:
            engine.dispose()

    auth = f"sqlite:///{(tmp_path / 'auth.db').as_posix()}"
    comp = f"sqlite:///{(tmp_path / 'comp.db').as_posix()}"
    monkeypatch.setenv("CHOOSEN_DATABASE_URL", auth)
    monkeypatch.setenv("CHOOSEN_SHARED_DATABASE_URL", comp)
    for secao, url, alvo, nome, coluna in (("alembic", auth, "0002", "usuario", "objetivo"),
                                           ("compartilhado", comp, "c0002", "video_publico", "legenda")):
        config = Config(str(ALEMBIC_INI), ini_section=secao)
        command.upgrade(config, "head")
        assert coluna in tabela(url, nome)
        command.downgrade(config, alvo)
        assert coluna not in tabela(url, nome)
        command.upgrade(config, "head")
    assert {"objetivo"} <= tabela(comp, "usuario_publico")
    assert {"media_avaliacao", "total_avaliacoes"} <= tabela(comp, "video_publico")


def test_video_publico_leva_resumo_e_avaliacao(amb):
    from app.infraestrutura.catalogo import VIDEO_PUBLICO

    amb.criar_video("v1", "tips", caption="Um resumo de verdade")
    ana, _ = _cadastrar(amb, "Ana", "ana@teste.com")
    bia, _ = _cadastrar(amb, "Bia", "bia@teste.com")
    publico = lambda: amb.app.state.plataforma.clientes["historico"].obter(VIDEO_PUBLICO, "v1")  # noqa: E731
    assert (publico()["legenda"], publico()["media_avaliacao"], publico()["total_avaliacoes"]) == (
        "Um resumo de verdade", None, 0)
    c, url = amb.cliente, "/api/v1/videos/v1/avaliacao"
    c.put(url, json={"nota": 5}, headers=ana.headers)
    c.put(url, json={"nota": 2}, headers=bia.headers)
    assert (publico()["media_avaliacao"], publico()["total_avaliacoes"]) == (3.5, 2)
    c.delete(url, headers=bia.headers)
    assert (publico()["media_avaliacao"], publico()["total_avaliacoes"]) == (5.0, 1)
