"""Comentários de vídeo: quem comenta grava no banco e todos leem a lista."""


def test_comentario_publicado_aparece_para_todos_com_autor(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    c = amb.cliente
    assert c.get("/api/v1/videos/v1/comentarios").json() == []

    r = c.post("/api/v1/videos/v1/comentarios", json={"text": "Primeiro!"}, headers=ana.headers)
    assert r.status_code == 201 and r.json()["commentCount"] == 1
    c.post("/api/v1/videos/v1/comentarios", json={"text": "Que jogo"}, headers=amb.admin.headers)

    lista = c.get("/api/v1/videos/v1/comentarios").json()
    assert sorted(x["text"] for x in lista) == ["Primeiro!", "Que jogo"]
    assert all(x["author"] and x["postedAt"] == "agora mesmo" for x in lista)
    assert c.get("/api/v1/videos/nao-existe/comentarios").status_code == 404
    assert c.post("/api/v1/videos/v1/comentarios", json={"text": "x"}).status_code == 401
