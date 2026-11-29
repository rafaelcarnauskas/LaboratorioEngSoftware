"""F5 etapa 2: posição de reprodução por usuário ("continuar de mm:ss")."""

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from app.db.migrar import ALEMBIC_INI


def _url(video_id):
    return f"/api/v1/historico/posicoes/{video_id}"


def test_salva_le_e_isola_por_usuario(amb):
    c = amb.cliente
    amb.criar_video("v1", "sports", duracao=300)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bia = amb.cadastrar("Bia", "bia@teste.com")

    assert c.get(_url("v1"), headers=ana.headers).status_code == 404
    r = c.put(_url("v1"), json={"segundos": 125}, headers=ana.headers)
    assert r.status_code == 200 and r.json()["segundos"] == 125 and r.json()["atualizadoEm"]
    c.put(_url("v1"), json={"segundos": 40}, headers=bia.headers)
    c.put(_url("v1"), json={"segundos": 130}, headers=ana.headers)  # sobrescreve só a da Ana

    assert c.get(_url("v1"), headers=ana.headers).json()["segundos"] == 130
    assert c.get(_url("v1"), headers=bia.headers).json()["segundos"] == 40


def test_noventa_por_cento_apaga_a_posicao(amb):
    c = amb.cliente
    amb.criar_video("v1", "sports", duracao=300)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    c.put(_url("v1"), json={"segundos": 269}, headers=ana.headers)
    assert c.get(_url("v1"), headers=ana.headers).json()["segundos"] == 269
    r = c.put(_url("v1"), json={"segundos": 270}, headers=ana.headers)
    assert r.status_code == 204 and not r.content
    assert c.get(_url("v1"), headers=ana.headers).status_code == 404


def test_validacao_401_e_video_desconhecido(amb):
    c = amb.cliente
    amb.criar_video("v1", "sports", duracao=300)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    assert c.get(_url("v1")).status_code == 401
    assert c.put(_url("v1"), json={"segundos": 10}).status_code == 401
    assert c.put(_url("v1"), json={"segundos": -1}, headers=ana.headers).status_code == 422
    assert c.put(_url("v1"), json={"segundos": 301}, headers=ana.headers).status_code == 422
    assert c.put(_url("v1"), json={"segundos": "x"}, headers=ana.headers).status_code == 422
    assert c.put(_url("v1"), json={"segundos": 0}, headers=ana.headers).status_code == 200
    assert c.put(_url("nao-existe"), json={"segundos": 10}, headers=ana.headers).status_code == 404


def test_usuario_removido_apaga_as_posicoes(amb):
    c = amb.cliente
    amb.criar_video("v1", "sports", duracao=300)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bia = amb.cadastrar("Bia", "bia@teste.com")
    c.put(_url("v1"), json={"segundos": 100}, headers=ana.headers)
    c.put(_url("v1"), json={"segundos": 50}, headers=bia.headers)
    repo = amb.app.state.plataforma.historico.repositorio
    from app.autenticacao.modelo import Usuario

    with amb.app.state.session_local() as db:  # remoção publica UsuarioRemovido
        db.delete(db.get(Usuario, ana.id))
        db.commit()
    assert repo.posicao(ana.id, "v1") is None
    assert repo.posicao(bia.id, "v1")[0] == 50


def test_migration_de_historico_sobe_e_desce(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'historico.db').as_posix()}"
    monkeypatch.setenv("CHOOSEN_HISTORICO_DATABASE_URL", url)
    config = Config(str(ALEMBIC_INI), ini_section="historico")

    def tabelas():
        engine = create_engine(url)
        try:
            return set(inspect(engine).get_table_names())
        finally:
            engine.dispose()

    command.upgrade(config, "head")
    assert {"visualizacao", "posicao"} <= tabelas()
    command.downgrade(config, "h0001")
    assert "posicao" not in tabelas() and "visualizacao" in tabelas()
    command.upgrade(config, "head")
    assert "posicao" in tabelas()


def test_limpar_historico_apaga_as_posicoes(amb):
    c = amb.cliente
    amb.criar_video("v1", "sports", duracao=300)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    c.put(_url("v1"), json={"segundos": 100}, headers=ana.headers)
    assert c.delete("/api/v1/historico", headers=ana.headers).status_code == 204
    assert c.get(_url("v1"), headers=ana.headers).status_code == 404


def test_primeiro_put_concorrente_repete_e_ultima_escrita_vence(amb, monkeypatch):
    from sqlalchemy.orm import Session

    from app.historico.modelo import PosicaoTabela

    c = amb.cliente
    amb.criar_video("v1", "sports", duracao=300)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    merge_original = Session.merge
    disparou = []

    def merge_com_concorrente(self, objeto, *args, **kwargs):
        # Outro PUT insere a mesma PK entre o SELECT do merge e o INSERT deste.
        if isinstance(objeto, PosicaoTabela) and not disparou:
            disparou.append(True)
            resultado = merge_original(self, objeto, *args, **kwargs)
            with amb.app.state.plataforma.historico.fabrica.begin() as outra:
                outra.add(PosicaoTabela(usuario_id=objeto.usuario_id, video_id=objeto.video_id,
                                        segundos=7, atualizado_em=objeto.atualizado_em))
            return resultado
        return merge_original(self, objeto, *args, **kwargs)

    monkeypatch.setattr(Session, "merge", merge_com_concorrente)
    r = c.put(_url("v1"), json={"segundos": 100}, headers=ana.headers)
    monkeypatch.undo()
    assert r.status_code == 200 and disparou
    assert c.get(_url("v1"), headers=ana.headers).json()["segundos"] == 100
