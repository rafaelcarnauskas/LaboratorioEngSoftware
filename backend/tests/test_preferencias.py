"""F3: pontos por categoria e recomendados, a partir do histórico."""

import pytest

from app.historico.servico import peso_visualizacao


@pytest.mark.parametrize("segundos, peso", [(1, 1), (29, 1), (30, 2), (269, 2), (270, 3), (300, 3), (900, 3)])
def test_pesos_por_fracao_da_duracao(segundos, peso):
    assert peso_visualizacao(segundos, 300) == peso


def _ranking(amb, usuario):
    r = amb.cliente.get("/api/v1/historico/preferencias/categorias", headers=usuario.headers)
    assert r.status_code == 200
    return [(p["categoria"], p["pontos"]) for p in r.json()]


def _recomendados(amb, usuario, limite=10):
    r = amb.cliente.get("/api/v1/historico/recomendados", params={"limite": limite}, headers=usuario.headers)
    assert r.status_code == 200
    return [v["id"] for v in r.json()]


def test_cinco_sequencias_de_uso_mudam_o_ranking(amb):
    # Catálogo de 5 min; criado em ordem, então o último é o mais recente.
    for vid, cat in [("s1", "sports"), ("s2", "sports"), ("s3", "sports"), ("c1", "cute"), ("c2", "cute"),
                     ("t1", "tips"), ("t2", "tips"), ("k1", "technology")]:
        amb.criar_video(vid, cat)
    u = amb.cadastrar("Usuária", "uso@teste.com")
    assert _ranking(amb, u) == []
    assert _recomendados(amb, u)[0] == "k1"  # sem histórico: mais recente

    # 1) só clica em t1 (10 s de 300 = clicado)
    amb.assistir(u, "t1", 10)
    assert _ranking(amb, u) == [("tips", 1)]
    assert _recomendados(amb, u)[0] == "t2"

    # 2) assiste c1 inteiro
    amb.assistir(u, "c1", 300)
    assert _ranking(amb, u) == [("cute", 3), ("tips", 1)]
    assert _recomendados(amb, u)[:2] == ["c2", "t2"]

    # 3) assiste parte de s1 e s2 (s2 pela reprodução do player, que chega por mensagem)
    amb.assistir(u, "s1", 150)
    r = amb.cliente.post("/api/v1/videos/s2/reproductions", json={"seconds": 60}, headers=u.headers)
    assert r.status_code == 201
    assert _ranking(amb, u) == [("sports", 4), ("cute", 3), ("tips", 1)]
    assert _recomendados(amb, u)[:3] == ["s3", "c2", "t2"]

    # 4) termina t1 (revisitar soma os segundos) e assiste t2 inteiro
    amb.assistir(u, "t1", 290)
    amb.assistir(u, "t2", 300)
    assert _ranking(amb, u) == [("tips", 6), ("sports", 4), ("cute", 3)]
    assert _recomendados(amb, u) == ["s3", "c2", "k1"]

    # 5) assiste c2 e k1 inteiros: cute empata com tips (desempate alfabético)
    amb.assistir(u, "c2", 300)
    amb.assistir(u, "k1", 280)
    assert _ranking(amb, u) == [("cute", 6), ("tips", 6), ("sports", 4), ("technology", 3)]
    assert _recomendados(amb, u) == ["s3"]
    assert _recomendados(amb, u, limite=1) == ["s3"]


def test_recomendados_sem_sessao_e_formato(amb):
    amb.criar_video("v1", "sports")
    assert amb.cliente.get("/api/v1/historico/recomendados").status_code == 401
    u = amb.cadastrar("Ana", "ana@teste.com")
    item = amb.cliente.get("/api/v1/historico/recomendados", headers=u.headers).json()[0]
    assert item["id"] == "v1" and item["author"] == amb.cliente.get("/api/v1/videos/v1").json()["author"]
    assert {"title", "category", "duration", "image", "publishedAt", "categoryPoints"} <= item.keys()


def test_recomendado_tem_formato_de_video(amb):
    amb.criar_video("v1", "sports")
    u = amb.cadastrar("Ana", "ana@teste.com")
    rec = amb.cliente.get("/api/v1/historico/recomendados", headers=u.headers).json()[0]
    video = amb.cliente.get("/api/v1/videos/v1").json()
    assert set(video) <= set(rec)
    assert all(rec[k] == video[k] for k in ("id", "title", "category", "author", "duration", "postedAt"))


def test_cinco_sequencias_com_dois_usuarios_sem_vazamento(amb):
    # Mesmo catálogo de 5 min; ordem de criação = recência (k1 mais recente).
    for vid, cat in [("s1", "sports"), ("s2", "sports"), ("c1", "cute"), ("c2", "cute"),
                     ("t1", "tips"), ("t2", "tips"), ("k1", "technology")]:
        amb.criar_video(vid, cat)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bruno = amb.cadastrar("Bruno", "bruno@teste.com")

    def player(u, vid, segundos):
        r = amb.cliente.post(f"/api/v1/videos/{vid}/reproductions", json={"seconds": segundos}, headers=u.headers)
        assert r.status_code == 201

    def confere(rank_ana, rec_ana, rank_bruno, rec_bruno):
        assert (_ranking(amb, ana), _recomendados(amb, ana)) == (rank_ana, rec_ana)
        assert (_ranking(amb, bruno), _recomendados(amb, bruno)) == (rank_bruno, rec_bruno)

    # 1) Ana clica em t1; Bruno assiste c1 inteiro
    amb.assistir(ana, "t1", 10)
    amb.assistir(bruno, "c1", 300)
    confere([("tips", 1)], ["t2", "k1", "c2", "c1", "s2", "s1"],
            [("cute", 3)], ["c2", "k1", "t2", "t1", "s2", "s1"])

    # 2) Ana assiste c1 inteiro; Bruno vê parte de s1 pelo player (mensagem)
    amb.assistir(ana, "c1", 300)
    player(bruno, "s1", 60)
    confere([("cute", 3), ("tips", 1)], ["c2", "t2", "k1", "s2", "s1"],
            [("cute", 3), ("sports", 2)], ["c2", "s2", "k1", "t2", "t1"])

    # 3) Ana vê 10 % de s2 pelo player; Bruno clica em t1: ranking igual, recomendados não
    player(ana, "s2", 30)
    amb.assistir(bruno, "t1", 5)
    confere([("cute", 3), ("sports", 2), ("tips", 1)], ["c2", "s1", "t2", "k1"],
            [("cute", 3), ("sports", 2), ("tips", 1)], ["c2", "s2", "t2", "k1"])

    # 4) Ana termina t1 (soma: assistido); Bruno assiste 93 % de k1
    amb.assistir(ana, "t1", 290)
    amb.assistir(bruno, "k1", 280)
    confere([("cute", 3), ("tips", 3), ("sports", 2)], ["t2", "c2", "s1", "k1"],  # empate: mais recente
            [("cute", 3), ("technology", 3), ("sports", 2), ("tips", 1)], ["c2", "s2", "t2"])

    # 5) Ana assiste c2; Bruno termina s1
    amb.assistir(ana, "c2", 300)
    amb.assistir(bruno, "s1", 240)
    confere([("cute", 6), ("tips", 3), ("sports", 2)], ["t2", "s1", "k1"],
            [("cute", 3), ("sports", 3), ("technology", 3), ("tips", 1)], ["c2", "s2", "t2"])
    assert _recomendados(amb, ana, limite=1) == ["t2"]
