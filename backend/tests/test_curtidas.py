"""Curtida persiste: o número e o "eu curti" voltam no GET, por usuário."""


def _video(amb, usuario, video_id):
    r = amb.cliente.get(f"/api/v1/videos/{video_id}", headers=usuario.headers)
    assert r.status_code == 200, r.text
    return r.json()


def test_curtir_persiste_e_e_por_usuario(amb):
    amb.criar_video("v-like", "basquete")
    outro = amb.cadastrar("Outra", "outra@teste.com")

    r = amb.cliente.put("/api/v1/videos/v-like/curtida", headers=amb.admin.headers)
    assert r.status_code == 200, r.text
    assert (r.json()["likes"], r.json()["minhaCurtida"]) == (1, True)

    assert (_video(amb, amb.admin, "v-like")["likes"], _video(amb, amb.admin, "v-like")["minhaCurtida"]) == (1, True)
    assert (_video(amb, outro, "v-like")["likes"], _video(amb, outro, "v-like")["minhaCurtida"]) == (1, False)
    lista = amb.cliente.get("/api/v1/videos", headers=amb.admin.headers).json()
    assert next(v for v in lista if v["id"] == "v-like")["minhaCurtida"] is True

    # Curtir de novo não conta duas vezes; descurtir volta a zero.
    amb.cliente.put("/api/v1/videos/v-like/curtida", headers=amb.admin.headers)
    r = amb.cliente.delete("/api/v1/videos/v-like/curtida", headers=amb.admin.headers)
    assert (r.json()["likes"], r.json()["minhaCurtida"]) == (0, False)


def test_comentar_atualiza_contagem_no_get(amb):
    amb.criar_video("v-cont", "basquete")
    amb.cliente.post("/api/v1/videos/v-cont/comentarios", json={"text": "um"}, headers=amb.admin.headers)
    amb.cliente.post("/api/v1/videos/v-cont/comentarios", json={"text": "dois"}, headers=amb.admin.headers)
    assert _video(amb, amb.admin, "v-cont")["commentCount"] == 2
