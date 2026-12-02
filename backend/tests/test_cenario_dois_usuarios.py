"""Dois usuários usando avaliação, gestão de vídeos e preferências juntos."""


def test_dois_usuarios_tres_features(amb):
    c = amb.cliente
    # F2: o administrador monta o catálogo.
    for vid, cat in [("esporte-a", "sports"), ("esporte-b", "sports"), ("pet-a", "cute"), ("pet-b", "cute"),
                     ("dica-a", "tips")]:
        amb.criar_video(vid, cat)
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bruno = amb.cadastrar("Bruno", "bruno@teste.com")

    # Ana gosta de esporte; Bruno de pets.
    amb.assistir(ana, "esporte-a", 300)
    amb.assistir(ana, "pet-a", 20)
    amb.assistir(bruno, "pet-a", 300)
    amb.assistir(bruno, "pet-b", 150)
    amb.assistir(bruno, "esporte-a", 5)

    # F1: cada um avalia.
    c.put("/api/v1/videos/esporte-a/avaliacao", json={"nota": 5, "comentario": "jogaço"}, headers=ana.headers)
    c.put("/api/v1/videos/esporte-a/avaliacao", json={"nota": 3}, headers=bruno.headers)
    c.put("/api/v1/videos/pet-a/avaliacao", json={"nota": 4}, headers=bruno.headers)

    va = c.get("/api/v1/videos/esporte-a", headers=ana.headers).json()
    vb = c.get("/api/v1/videos/esporte-a", headers=bruno.headers).json()
    assert (va["mediaAvaliacao"], va["totalAvaliacoes"]) == (4.0, 2)
    assert (va["minhaAvaliacao"], vb["minhaAvaliacao"]) == (5, 3)
    assert [m["videoId"] for m in c.get("/api/v1/videos/avaliacoes/minhas", headers=ana.headers).json()] == ["esporte-a"]
    assert [m["videoId"] for m in c.get("/api/v1/videos/avaliacoes/minhas", headers=bruno.headers).json()] \
        == ["pet-a", "esporte-a"]
    # empate na média (4.0): esporte-a tem mais avaliações
    ordem = [v["id"] for v in c.get("/api/v1/videos", params={"ordenar": "avaliacao", "notaMinima": 4}).json()]
    assert ordem == ["esporte-a", "pet-a"]

    # F3: rankings independentes.
    pref = lambda u: [(p["categoria"], p["pontos"]) for p in  # noqa: E731
                      c.get("/api/v1/historico/preferencias/categorias", headers=u.headers).json()]
    assert pref(ana) == [("sports", 3), ("cute", 1)]
    assert pref(bruno) == [("cute", 5), ("sports", 1)]
    rec = lambda u: [v["id"] for v in c.get("/api/v1/historico/recomendados", headers=u.headers).json()]  # noqa: E731
    assert rec(ana) == ["esporte-b", "pet-b", "dica-a"]
    assert rec(bruno) == ["esporte-b", "dica-a"]

    # F2 de novo: removido some do catálogo, das recomendações e das avaliações.
    assert c.delete("/api/v1/videos/esporte-b", headers=amb.admin.headers).status_code == 204
    assert rec(ana) == ["pet-b", "dica-a"]
    assert c.put("/api/v1/videos/pet-a/avaliacao", json={"nota": 2}, headers=amb.admin.headers).status_code == 200
    c.delete("/api/v1/videos/pet-a", headers=amb.admin.headers)
    assert [m["videoId"] for m in c.get("/api/v1/videos/avaliacoes/minhas", headers=bruno.headers).json()] \
        == ["esporte-a"]
    assert pref(bruno) == [("cute", 2), ("sports", 1)]  # visualização de vídeo removido não conta
