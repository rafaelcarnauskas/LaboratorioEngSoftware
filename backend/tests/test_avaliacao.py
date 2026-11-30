"""F1: avaliação de vídeos (nota 1 a 5, média, minhas avaliações, ordenação)."""


def test_avaliar_substitui_e_calcula_media(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bia = amb.cadastrar("Bia", "bia@teste.com")
    c = amb.cliente

    r = c.put("/api/v1/videos/v1/avaliacao", json={"nota": 2}, headers=ana.headers)
    assert r.status_code == 200
    assert (r.json()["mediaAvaliacao"], r.json()["totalAvaliacoes"], r.json()["minhaAvaliacao"]) == (2.0, 1, 2)

    c.put("/api/v1/videos/v1/avaliacao", json={"nota": 5, "comentario": "ótimo"}, headers=ana.headers)
    r = c.put("/api/v1/videos/v1/avaliacao", json={"nota": 4}, headers=bia.headers)
    assert (r.json()["mediaAvaliacao"], r.json()["totalAvaliacoes"], r.json()["minhaAvaliacao"]) == (4.5, 2, 4)

    anonimo = c.get("/api/v1/videos/v1").json()
    assert anonimo["minhaAvaliacao"] is None and anonimo["totalAvaliacoes"] == 2

    r = c.delete("/api/v1/videos/v1/avaliacao", headers=ana.headers)
    assert (r.json()["mediaAvaliacao"], r.json()["totalAvaliacoes"], r.json()["minhaAvaliacao"]) == (4.0, 1, None)


def test_validacao_e_autenticacao(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    c = amb.cliente
    assert c.put("/api/v1/videos/v1/avaliacao", json={"nota": 6}, headers=ana.headers).status_code == 422
    assert c.put("/api/v1/videos/v1/avaliacao", json={"nota": 0}, headers=ana.headers).status_code == 422
    assert c.put("/api/v1/videos/v1/avaliacao", json={"nota": 3}).status_code == 401
    assert c.put("/api/v1/videos/nao-existe/avaliacao", json={"nota": 3}, headers=ana.headers).status_code == 404
    assert c.get("/api/v1/videos/avaliacoes/minhas").status_code == 401


def test_minhas_avaliacoes_e_ordenacao(amb):
    for vid in ("a", "b", "c"):
        amb.criar_video(vid, "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    c = amb.cliente
    c.put("/api/v1/videos/a/avaliacao", json={"nota": 3}, headers=ana.headers)
    c.put("/api/v1/videos/b/avaliacao", json={"nota": 5, "comentario": "top"}, headers=ana.headers)

    minhas = c.get("/api/v1/videos/avaliacoes/minhas", headers=ana.headers).json()
    assert [(m["videoId"], m["nota"], m["comentario"]) for m in minhas] == [("b", 5, "top"), ("a", 3, None)]
    assert minhas[0]["titulo"] == "Vídeo b" and minhas[0]["avaliadoEm"].endswith("Z")

    ordem = [v["id"] for v in c.get("/api/v1/videos", params={"ordenar": "avaliacao"}).json()]
    assert ordem == ["b", "a", "c"]  # sem avaliação vai para o fim
    filtrados = c.get("/api/v1/videos", params={"ordenar": "avaliacao", "notaMinima": 4}).json()
    assert [v["id"] for v in filtrados] == ["b"]


def test_put_concorrente_nao_vira_500(amb, monkeypatch):
    from sqlalchemy.orm import Session

    from app.videos.modelo import Avaliacao

    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    fabrica = amb.app.state.plataforma.fabricas["videos"]
    merge_original = Session.merge
    chamadas = []

    def merge_com_concorrente(self, objeto, **kw):
        resultado = merge_original(self, objeto, **kw)
        if isinstance(objeto, Avaliacao) and not chamadas:
            # outro PUT grava a mesma chave entre o SELECT e o INSERT deste
            with fabrica.begin() as outra:
                outra.add(Avaliacao(video_id=objeto.video_id, usuario_id=objeto.usuario_id, nota=1,
                                    avaliado_em=objeto.avaliado_em))
        if isinstance(objeto, Avaliacao):  # avaliar agora também publica VideoAtualizado (outros merges)
            chamadas.append(objeto)
        return resultado

    monkeypatch.setattr(Session, "merge", merge_com_concorrente)
    r = amb.cliente.put("/api/v1/videos/v1/avaliacao", json={"nota": 4}, headers=ana.headers)
    assert r.status_code == 200, r.text
    assert (r.json()["minhaAvaliacao"], r.json()["totalAvaliacoes"]) == (4, 1)
    assert len(chamadas) == 2


def test_token_opcional_no_catalogo(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bia = amb.cadastrar("Bia", "bia@teste.com")
    c = amb.cliente
    c.put("/api/v1/videos/v1/avaliacao", json={"nota": 5}, headers=ana.headers)

    lixo = c.get("/api/v1/videos", headers={"Authorization": "Bearer lixo"})
    assert lixo.status_code == 200 and lixo.json()[0]["minhaAvaliacao"] is None
    assert c.get("/api/v1/videos/v1", headers={"Authorization": "Bearer lixo"}).json()["minhaAvaliacao"] is None
    de_bia = c.get("/api/v1/videos", headers=bia.headers).json()[0]
    assert (de_bia["minhaAvaliacao"], de_bia["totalAvaliacoes"]) == (None, 1)
    assert c.get("/api/v1/videos", headers=ana.headers).json()[0]["minhaAvaliacao"] == 5


def test_meu_comentario_so_para_quem_escreveu(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bia = amb.cadastrar("Bia", "bia@teste.com")
    c = amb.cliente
    r = c.put("/api/v1/videos/v1/avaliacao", json={"nota": 4, "comentario": "gostei"}, headers=ana.headers)
    assert r.json()["meuComentario"] == "gostei"
    assert c.get("/api/v1/videos", headers=ana.headers).json()[0]["meuComentario"] == "gostei"
    assert c.get("/api/v1/videos", headers=bia.headers).json()[0]["meuComentario"] is None
    assert c.get("/api/v1/videos", headers={"Authorization": "Bearer lixo"}).json()[0]["meuComentario"] is None
    assert c.get("/api/v1/videos").json()[0]["meuComentario"] is None
    r = c.put("/api/v1/videos/v1/avaliacao", json={"nota": 4}, headers=ana.headers)
    assert r.json()["meuComentario"] is None
