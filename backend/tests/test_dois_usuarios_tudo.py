"""F6 (slide, item 1): dois usuários usando todas as funcionalidades, com isolamento a cada passo."""

import json

from conftest import SENHA, Usuario

V = "/api/v1"


def _cadastrar(c, nome, email, objetivo):
    r = c.post(f"{V}/auth/cadastro", json={"name": nome, "email": email, "password": SENHA, "objective": objetivo})
    assert r.status_code == 201, r.text
    return Usuario(r.json()["user"]["id"], {"Authorization": f"Bearer {r.json()['token']}"})


def _ok(r, status=200):
    assert r.status_code == status, r.text
    return r.json() if r.content else None


def test_dois_usuarios_todas_as_funcionalidades(amb, tmp_path):
    c, adm = amb.cliente, amb.admin.headers
    # Admin (item 7): catálogo pela importação; exporta de volta.
    catalogo = [{"id": vid, "title": f"Vídeo {vid}", "category": cat, "duration": dur, "communityId": com,
                 "caption": f"Resumo de {vid}"}
                for vid, cat, dur, com in [("dica", "tips", 300, "poli-usp"), ("tec", "technology", 300, "poli-usp"),
                                           ("humor", "humor", 300, "vida-de-pet"), ("pet", "cute", 300, "vida-de-pet"),
                                           ("bola", "sports", 300, "poli-usp")]]
    rel = _ok(c.post(f"{V}/videos/importar", content=json.dumps(catalogo),
                     headers={**adm, "Content-Type": "application/json"}))
    assert (rel["criados"], rel["erros"]) == (5, [])
    assert {v["id"] for v in _ok(c.get(f"{V}/videos/exportar", headers=adm))} == {v["id"] for v in catalogo}

    # 1 / 9: cadastro com objetivo (e-mail + senha); login funciona; perfil só do próprio.
    ana = _cadastrar(c, "Ana", "ana@teste.com", "aprender")
    bruno = _cadastrar(c, "Bruno", "bruno@teste.com", "entreter")
    assert _ok(c.post(f"{V}/auth/login", json={"email": "ana@teste.com", "password": SENHA}))["user"]["objective"] == "aprender"
    assert _ok(c.get(f"{V}/usuarios/me", headers=bruno.headers))["objective"] == "entreter"
    assert c.post(f"{V}/videos", json=catalogo[0], headers=ana.headers).status_code == 403  # autorização

    # 3: recomendados de partida diferentes (objetivo).
    rec = lambda u: [v["id"] for v in _ok(c.get(f"{V}/historico/recomendados", headers=u.headers))]  # noqa: E731
    assert rec(ana)[:2] == ["tec", "dica"] and rec(bruno)[:3] == ["bola", "pet", "humor"]

    # 4: assistir pela rota do front e pelo player; posição por usuário.
    amb.assistir(ana, "dica", 300)
    _ok(c.post(f"{V}/videos/tec/reproductions", json={"seconds": 60}, headers=ana.headers), 201)
    amb.assistir(bruno, "humor", 300)
    _ok(c.put(f"{V}/historico/posicoes/pet", json={"segundos": 120}, headers=bruno.headers))
    assert c.get(f"{V}/historico/posicoes/pet", headers=ana.headers).status_code == 404
    assert _ok(c.get(f"{V}/historico/posicoes/pet", headers=bruno.headers))["segundos"] == 120
    vistos = lambda u: {v["findId"] for v in _ok(c.get(f"{V}/historico/recentes?limite=10", headers=u.headers))}  # noqa: E731
    assert vistos(ana) == {"dica", "tec"} and vistos(bruno) == {"humor"}

    # 3: preferências por usuário.
    pref = lambda u: [(p["categoria"], p["pontos"]) for p in _ok(c.get(f"{V}/historico/preferencias/categorias", headers=u.headers))]  # noqa: E731
    assert pref(ana) == [("tips", 3), ("technology", 2)] and pref(bruno) == [("humor", 3)]
    assert "dica" not in rec(ana) and "humor" not in rec(bruno)

    # 5: avaliação + comentário + histórico de avaliações.
    _ok(c.put(f"{V}/videos/dica/avaliacao", json={"nota": 5, "comentario": "ótima dica"}, headers=ana.headers))
    _ok(c.put(f"{V}/videos/dica/avaliacao", json={"nota": 3}, headers=bruno.headers))
    _ok(c.put(f"{V}/videos/humor/avaliacao", json={"nota": 4}, headers=bruno.headers))
    minhas = lambda u: [(a["videoId"], a["nota"]) for a in _ok(c.get(f"{V}/videos/avaliacoes/minhas", headers=u.headers))]  # noqa: E731
    assert minhas(ana) == [("dica", 5)] and sorted(minhas(bruno)) == [("dica", 3), ("humor", 4)]
    assert _ok(c.get(f"{V}/videos/dica", headers=bruno.headers))["meuComentario"] is None

    # 2: busca nos quatro modos (classificar/avaliação, catálogo, resumo, perfil do criador).
    busca = lambda **p: [v["id"] for v in _ok(c.get(f"{V}/busca", params=p, headers=ana.headers))]  # noqa: E731
    assert busca(ordem="rating")[:2] == ["dica", "humor"]  # dica 4,0 (2) · humor 4,0 (1)
    assert sorted(busca(comunidade="vida-de-pet")) == ["humor", "pet"]
    assert busca(termo="Resumo de bola") == ["bola"]
    assert sorted(busca(autor=amb.admin.id)) == sorted(v["id"] for v in catalogo)
    assert busca(ordem="title")[0] == "bola"

    # Listas por usuário.
    lista = _ok(c.post(f"{V}/listas", json={"name": "Estudo"}, headers=ana.headers), 201)
    _ok(c.post(f"{V}/listas/{lista['id']}/itens", json={"videoId": "tec"}, headers=ana.headers), 201)
    assert [l["videoIds"] for l in _ok(c.get(f"{V}/listas", headers=ana.headers))] == [["tec"]]
    assert _ok(c.get(f"{V}/listas", headers=bruno.headers)) == []
    assert c.get(f"{V}/listas/{lista['id']}", headers=bruno.headers).status_code == 404

    # 5b / 6: fatura, pagamento e e-mail, cada um a sua.
    fa = _ok(c.post(f"{V}/cobranca/faturas", headers=ana.headers), 201)
    fb = _ok(c.post(f"{V}/cobranca/faturas", headers=bruno.headers), 201)
    assert [i["videoId"] for i in fa["itens"]] == ["dica", "tec"] and [i["videoId"] for i in fb["itens"]] == ["humor"]
    assert c.get(f"{V}/cobranca/faturas/{fa['id']}", headers=bruno.headers).status_code == 404
    assert _ok(c.post(f"{V}/cobranca/faturas/{fa['id']}/pagamento", json={"forma": "pix"}, headers=ana.headers))["status"] == "paga"
    assert _ok(c.post(f"{V}/cobranca/faturas/{fb['id']}/email", headers=bruno.headers))["para"] == "bruno@teste.com"
    caixa = _ok(c.get(f"{V}/cobranca/caixa-de-saida", headers=adm))
    assert {(e["para"], e["assunto"].split()[0]) for e in caixa} == {("ana@teste.com", "Recibo"), ("bruno@teste.com", "Fatura")}
    assert c.get(f"{V}/cobranca/caixa-de-saida", headers=ana.headers).status_code == 403

    # 7: admin remove um vídeo → some da busca, dos recomendados e das avaliações dos dois; fatura fica.
    assert c.delete(f"{V}/videos/dica", headers=adm).status_code == 204
    assert "dica" not in busca() and "dica" not in rec(bruno)
    assert minhas(ana) == [] and minhas(bruno) == [("humor", 4)]
    assert [i["videoId"] for i in _ok(c.get(f"{V}/cobranca/faturas/{fa['id']}", headers=ana.headers))["itens"]] == ["dica", "tec"]

    # 8: os números do painel (cada serviço) são de cada um.
    tempo = lambda u: _ok(c.get(f"{V}/tempo/resumo", headers=u.headers))["todayMinutes"]  # noqa: E731
    assert tempo(ana) == 6 and tempo(bruno) == 5
