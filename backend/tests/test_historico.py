"""Histórico por vídeo e dia: tempo de tela no dia certo, recentes sem repetir e selo."""
from datetime import datetime

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from app.db.migrar import ALEMBIC_INI
from app.historico.api import get_agora
from app.historico.modelo import Visualizacao
from app.historico.servico import FUSO, mesclar, minutos_do_dia, recentes

V = "/api/v1"


def _ms(*data):
    return int(datetime(*data, tzinfo=FUSO).timestamp() * 1000)


SEGUNDA = _ms(2026, 3, 9, 12, 0)
TERCA = _ms(2026, 3, 10, 12, 0)


def test_mesclar_separa_por_dia_e_junta_no_mesmo_dia():
    vs = mesclar([], Visualizacao("v1", 600, SEGUNDA))
    vs = mesclar(vs, Visualizacao("v1", 60, TERCA))
    vs = mesclar(vs, Visualizacao("v1", 30, TERCA + 60_000))
    assert vs == [Visualizacao("v1", 90, TERCA + 60_000), Visualizacao("v1", 600, SEGUNDA)]
    assert minutos_do_dia(vs, "2026-03-09") == 10
    assert minutos_do_dia(vs, "2026-03-10") == 2


def test_dia_segue_o_fuso_de_sao_paulo():
    # 23:30 de segunda em São Paulo já é terça em UTC; 00:30 de terça é outro dia local.
    vs = mesclar([], Visualizacao("v1", 60, _ms(2026, 3, 9, 23, 30)))
    vs = mesclar(vs, Visualizacao("v1", 120, _ms(2026, 3, 10, 0, 30)))
    assert len(vs) == 2
    assert minutos_do_dia(vs, "2026-03-09") == 1
    assert minutos_do_dia(vs, "2026-03-10") == 2


class _Repo:
    def __init__(self, vs):
        self._vs = vs

    def visualizacoes(self, _usuario):
        return list(self._vs)


def test_recentes_nao_repetem_o_video():
    vs = [Visualizacao("v1", 60, TERCA), Visualizacao("v2", 60, TERCA - 1000),
          Visualizacao("v1", 600, SEGUNDA)]
    assert [v.find_id for v in recentes(_Repo(vs), "u")] == ["v1", "v2"]
    assert recentes(_Repo(vs), "u")[0].assistido_em == TERCA


def _assistir(amb, u, video_id, segundos, quando):
    r = amb.cliente.post(f"{V}/historico/visualizacoes",
                         json={"findId": video_id, "seconds": segundos, "watchedAt": quando}, headers=u.headers)
    assert r.status_code == 201, r.text
    return r.json()


def _resumo(amb, u, agora):
    amb.app.dependency_overrides[get_agora] = lambda: agora
    try:
        r = amb.cliente.get(f"{V}/tempo/resumo", headers=u.headers)
        assert r.status_code == 200, r.text
        return r.json()
    finally:
        amb.app.dependency_overrides.pop(get_agora)


def test_dez_minutos_na_segunda_e_um_na_terca(amb):
    u = amb.cadastrar("Ana", "ana@teste.com")
    assert _assistir(amb, u, "v1", 600, SEGUNDA)["seconds"] == 600
    assert _assistir(amb, u, "v1", 60, TERCA) == {"findId": "v1", "seconds": 60, "watchedAt": TERCA}
    _assistir(amb, u, "v2", 30, TERCA + 1000)

    resumo = _resumo(amb, u, TERCA + 3_600_000)
    por_dia = {d["dayKey"]: d["minutes"] for d in resumo["weekUsage"]}
    assert por_dia["2026-03-09"] == 10
    assert por_dia["2026-03-10"] == 2  # 60 s + 30 s, arredondado
    assert resumo["todayMinutes"] == 2

    recentes_api = amb.cliente.get(f"{V}/historico/recentes?limite=10", headers=u.headers).json()
    assert [v["findId"] for v in recentes_api] == ["v2", "v1"]
    assert recentes_api[1]["watchedAt"] == TERCA

    todas = amb.cliente.get(f"{V}/historico/visualizacoes", headers=u.headers).json()
    assert [(v["findId"], v["seconds"]) for v in todas] == [("v2", 30), ("v1", 60), ("v1", 600)]

    grupos = amb.cliente.get(f"{V}/historico", headers=u.headers).json()
    assert [[v["findId"] for v in g["items"]] for g in grupos] == [["v2", "v1"], ["v1"]]


def test_selo_conta_so_dias_com_uso_abaixo_do_limite(amb):
    u = amb.cadastrar("Bia", "bia@teste.com")
    agora = TERCA + 3_600_000
    assert _resumo(amb, u, agora)["balancedDays"] == 0  # nunca usou: sem selo

    _assistir(amb, u, "v1", 600, SEGUNDA)  # 10 min, abaixo do limite de 60
    assert _resumo(amb, u, agora)["balancedDays"] == 1

    _assistir(amb, u, "v2", 3600, TERCA)  # 60 min: atingiu o limite, não conta
    assert _resumo(amb, u, agora)["balancedDays"] == 1


def test_migracao_h0003_preserva_as_linhas(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'historico.db').as_posix()}"
    monkeypatch.setenv("CHOOSEN_HISTORICO_DATABASE_URL", url)
    config = Config(str(ALEMBIC_INI), ini_section="historico")
    usuario = "00000000-0000-0000-0000-000000000001"
    inserir = text("INSERT INTO visualizacao (usuario_id, video_id, segundos_assistidos, assistido_em) "
                   "VALUES (:u, :v, :s, :em)")
    linhas = text("SELECT video_id, segundos_assistidos, assistido_em FROM visualizacao "
                  "ORDER BY assistido_em")
    engine = create_engine(url)
    try:
        command.upgrade(config, "h0002")
        with engine.begin() as c:
            c.execute(inserir, {"u": usuario.replace("-", ""), "v": "v1", "s": 660,
                                "em": "2026-03-10 15:00:00.000000"})
        command.upgrade(config, "head")
        with engine.begin() as c:
            assert c.execute(linhas).all() == [("v1", 660, "2026-03-10 15:00:00.000000")]
            # A chave nova aceita o mesmo vídeo em outro dia.
            c.execute(inserir, {"u": usuario.replace("-", ""), "v": "v1", "s": 60,
                                "em": "2026-03-11 15:00:00.000000"})
        command.downgrade(config, "h0002")
        with engine.begin() as c:
            assert c.execute(linhas).all() == [("v1", 720, "2026-03-11 15:00:00.000000")]
    finally:
        engine.dispose()
