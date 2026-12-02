"""F4 etapa 1: VisualizacaoRegistrada do Histórico vira consumo na Cobrança."""

from datetime import timedelta

import pytest
from sqlalchemy import select

from app.cobranca.modelo import ConsumoTabela
from app.core.relogio import agora_utc
from app.historico.modelo import MensagemEnviada as EnviadaHistorico
from app.historico.modelo import VisualizacaoTabela
from app.mensageria import COBRANCA, HISTORICO, VISUALIZACAO_REGISTRADA, Mensagem, instante_iso


def _consumos(amb, usuario=None):
    with amb.app.state.plataforma.fabricas[COBRANCA]() as sessao:
        consulta = select(ConsumoTabela).order_by(ConsumoTabela.registrado_em)
        if usuario is not None:
            consulta = consulta.where(ConsumoTabela.usuario_id == usuario.id)
        return [(c.video_id, c.titulo, c.duracao_segundos, c.segundos) for c in sessao.scalars(consulta)]


def test_rota_do_front_e_player_geram_um_consumo_cada_com_o_incremento(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    amb.assistir(ana, "v1", 100)
    r = amb.cliente.post("/api/v1/videos/v1/reproductions", json={"seconds": 50}, headers=ana.headers)
    assert r.status_code == 201
    # Histórico acumula 150; a cobrança recebe os dois incrementos.
    assert _consumos(amb, ana) == [("v1", "Vídeo v1", 300, 100), ("v1", "Vídeo v1", 300, 50)]


def test_teto_na_duracao_titulo_congelado_e_video_inexistente_ignorado(amb):
    amb.criar_video("v1", "sports", duracao=60)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    amb.assistir(ana, "v1", 500)
    amb.assistir(ana, "nao-existe", 30)
    h = amb.admin.headers
    assert amb.cliente.patch("/api/v1/videos/v1", json={"title": "Novo"}, headers=h).status_code == 200
    assert amb.cliente.delete("/api/v1/videos/v1", headers=h).status_code == 204
    assert _consumos(amb, ana) == [("v1", "Vídeo v1", 60, 60)]


def test_instante_e_do_servidor_nao_do_watched_at(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    r = amb.cliente.post("/api/v1/historico/visualizacoes", json={"findId": "v1", "seconds": 10, "watchedAt": 1000},
                         headers=ana.headers)
    assert r.status_code == 201
    with amb.app.state.plataforma.fabricas[COBRANCA]() as sessao:
        registrado = sessao.scalars(select(ConsumoTabela.registrado_em)).one()
    assert abs(registrado - agora_utc()) < timedelta(minutes=1)


def test_reentrega_nao_duplica(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    amb.assistir(ana, "v1", 100)
    p = amb.app.state.plataforma
    with p.fabricas[HISTORICO]() as sessao:
        l = sessao.scalars(select(EnviadaHistorico).where(EnviadaHistorico.tipo == VISUALIZACAO_REGISTRADA)).one()
        mensagem = Mensagem(str(l.mensagem_id), l.tipo, HISTORICO, l.chave_entidade, instante_iso(l.criada_em),
                            dict(l.conteudo))
    p.barramento.publicar(mensagem)  # mesma mensagem de novo pelo barramento
    p.barramento._consumidores[COBRANCA](mensagem)  # e direto no consumidor
    assert len(_consumos(amb, ana)) == 1


def test_visualizacao_e_evento_na_mesma_transacao(amb, monkeypatch):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    p = amb.app.state.plataforma

    def falhar(*_a, **_kw):
        raise RuntimeError("outbox fora")

    monkeypatch.setattr(p.historico.outbox, "registrar", falhar)
    with pytest.raises(RuntimeError):
        amb.cliente.post("/api/v1/historico/visualizacoes", json={"findId": "v1", "seconds": 10}, headers=ana.headers)
    with p.fabricas[HISTORICO]() as sessao:
        assert sessao.scalars(select(VisualizacaoTabela)).all() == []
    assert _consumos(amb) == []


def test_usuario_removido_apaga_o_consumo(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bruno = amb.cadastrar("Bruno", "bruno@teste.com")
    amb.assistir(ana, "v1", 100)
    amb.assistir(bruno, "v1", 30)
    from app.autenticacao.modelo import Usuario

    with amb.app.state.session_local() as db:
        db.delete(db.get(Usuario, ana.id))
        db.commit()
    assert _consumos(amb, ana) == []
    assert _consumos(amb, bruno) == [("v1", "Vídeo v1", 300, 30)]
