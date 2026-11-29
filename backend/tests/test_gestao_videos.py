"""F2: gestão do banco de vídeos (só administrador), import/export e video_publico."""

import csv
import io
import json

from sqlalchemy import text

from app.infraestrutura.catalogo import VIDEO_PUBLICO
from app.videos.modelo import VideoTabela


def _publico(amb, video_id):
    return amb.app.state.plataforma.clientes["historico"].obter(VIDEO_PUBLICO, video_id)


def test_nao_admin_recebe_403(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    c, h = amb.cliente, ana.headers
    corpo = {"title": "x", "category": "sports", "duration": 300, "communityId": "poli-usp"}
    assert c.post("/api/v1/videos", json=corpo, headers=h).status_code == 403
    assert c.patch("/api/v1/videos/v1", json={"title": "y"}, headers=h).status_code == 403
    assert c.delete("/api/v1/videos/v1", headers=h).status_code == 403
    assert c.get("/api/v1/videos/exportar", headers=h).status_code == 403
    assert c.post("/api/v1/videos/importar", content=b"[]", headers={**h, "Content-Type": "application/json"}
                  ).status_code == 403
    assert c.post("/api/v1/videos", json=corpo).status_code == 401
    assert c.get("/api/v1/videos/exportar").status_code == 401
    assert c.post("/api/v1/videos/importar", content=b"[]", headers={"Content-Type": "application/json"}).status_code == 401
    # Admin de comunidade não é admin do sistema.
    bia = amb.cadastrar("Bia", "bia@teste.com")
    with amb.app.state.session_local() as db:
        db.execute(text("UPDATE usuario SET is_community_admin = 1 WHERE id = :id"), {"id": bia.id})
        db.commit()
    assert c.post("/api/v1/videos", json=corpo, headers=bia.headers).status_code == 403
    assert c.get("/api/v1/videos/v1").json()["title"] == "Vídeo v1"


def test_criar_editar_remover_sincroniza_video_publico(amb):
    c, h = amb.cliente, amb.admin.headers
    criado = amb.criar_video("v1", "Sports", caption="legenda")
    assert criado["category"] == "sports" and criado["duration"] == 300
    assert _publico(amb, "v1")["titulo"] == "Vídeo v1"

    assert c.post("/api/v1/videos", json={"id": "v1", "title": "t", "category": "x", "duration": 5,
                                          "communityId": "poli-usp"}, headers=h).status_code == 409
    invalido = {"title": "t", "category": "x", "duration": 5, "communityId": "nao-existe"}
    assert c.post("/api/v1/videos", json=invalido, headers=h).status_code == 422
    assert c.post("/api/v1/videos", json={**invalido, "communityId": "vida-de-pet", "nicheId": "basquete"},
                  headers=h).status_code == 422

    r = c.patch("/api/v1/videos/v1", json={"title": "Novo título", "duration": 120}, headers=h)
    assert r.status_code == 200 and r.json()["title"] == "Novo título" and r.json()["caption"] == "legenda"
    assert (_publico(amb, "v1")["titulo"], _publico(amb, "v1")["duracao_segundos"]) == ("Novo título", 120)

    assert c.delete("/api/v1/videos/v1", headers=h).status_code == 204
    assert c.get("/api/v1/videos/v1").status_code == 404
    assert [v["id"] for v in c.get("/api/v1/videos").json()] == []
    assert _publico(amb, "v1") is None
    with amb.app.state.plataforma.videos._fabrica() as sessao:
        assert sessao.get(VideoTabela, "v1").status == "removido"  # remoção lógica
    assert c.delete("/api/v1/videos/v1", headers=h).status_code == 404
    assert c.patch("/api/v1/videos/v1", json={"title": "z"}, headers=h).status_code == 404


def test_exportar_e_importar_ida_e_volta(amb):
    c, h = amb.cliente, amb.admin.headers
    amb.criar_video("v1", "sports", caption="primeiro")
    amb.criar_video("v2", "cute", duracao=42, communityId="vida-de-pet", nicheId="rotina",
                    image="/img/v2.png", mediaUrl="https://exemplo/v2.mp4")
    amb.criar_video("v3", "tips")

    r = c.get("/api/v1/videos/exportar", params={"formato": "json"}, headers=h)
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    exportado = r.json()
    assert {v["id"] for v in exportado} == {"v1", "v2", "v3"}

    r = c.get("/api/v1/videos/exportar", params={"formato": "csv"}, headers=h)
    assert r.headers["content-type"].startswith("text/csv")
    linhas = list(csv.DictReader(io.StringIO(r.text)))
    assert [l["id"] for l in linhas] == [v["id"] for v in exportado]
    assert linhas[0].keys() == exportado[0].keys()

    # Mesmo arquivo de volta: tudo atualizado, nada criado, banco igual.
    r = c.post("/api/v1/videos/importar", files={"arquivo": ("videos.json", json.dumps(exportado), "application/json")},
               headers=h)
    assert r.json() == {"criados": 0, "atualizados": 3, "restaurados": 0, "erros": []}
    assert c.get("/api/v1/videos/exportar", headers=h).json() == exportado

    # CSV: remove um, edita outro, acrescenta um novo e um inválido.
    c.delete("/api/v1/videos/v3", headers=h)
    linhas[0]["title"] = "Editado pelo CSV"
    linhas.append({**linhas[1], "id": "v4", "title": "Novo"})
    linhas.append({**linhas[1], "id": "v5", "duration": "abc"})
    saida = io.StringIO()
    escritor = csv.DictWriter(saida, fieldnames=list(linhas[0]))
    escritor.writeheader()
    escritor.writerows(linhas)
    r = c.post("/api/v1/videos/importar", files={"arquivo": ("videos.csv", saida.getvalue(), "text/csv")}, headers=h)
    relatorio = r.json()
    assert (relatorio["criados"], relatorio["atualizados"], relatorio["restaurados"]) == (1, 2, 1)  # v4 nasce, v3 volta
    assert relatorio["erros"] == [{"linha": 5, "id": "v5", "mensagem": "duration deve ser um inteiro em segundos."}]

    final = {v["id"]: v for v in c.get("/api/v1/videos/exportar", headers=h).json()}
    assert set(final) == {"v1", "v2", "v3", "v4"}
    original = {v["id"]: v for v in exportado}
    assert final["v2"] == original["v2"]
    assert final[linhas[0]["id"]]["title"] == "Editado pelo CSV"
    assert _publico(amb, "v3") is not None and _publico(amb, "v4")["titulo"] == "Novo"


def test_importar_corpo_cru_e_arquivo_invalido(amb):
    c, h = amb.cliente, amb.admin.headers
    corpo = json.dumps([{"title": "Sem id", "category": "humor", "duration": 300, "communityId": "poli-usp"}])
    r = c.post("/api/v1/videos/importar", content=corpo, headers={**h, "Content-Type": "application/json"})
    assert r.json()["criados"] == 1
    video = c.get("/api/v1/videos").json()[0]
    assert video["title"] == "Sem id"
    r = c.post("/api/v1/videos/importar", content=b"{nao e json", headers={**h, "Content-Type": "application/json"})
    assert r.status_code == 422


def test_patch_com_nulls_do_front(amb):
    c, h = amb.cliente, amb.admin.headers
    amb.criar_video("v1", "sports", caption="leg", image="/a.png")
    r = c.patch("/api/v1/videos/v1", json={"title": "Novo", "category": None, "duration": None,
                                           "communityId": None, "nicheId": None, "image": None, "caption": None},
                headers=h)
    assert r.status_code == 200, r.text
    v = r.json()
    assert (v["title"], v["category"], v["duration"], v["nicheId"], v["image"], v["caption"]) == \
        ("Novo", "sports", 300, None, None, "")
    corpo = {"id": None, "title": "t", "category": "x", "duration": 5, "communityId": "poli-usp",
             "nicheId": None, "caption": None, "image": None, "mediaUrl": None}
    assert c.post("/api/v1/videos", json=corpo, headers=h).status_code == 201


def _importar(amb, nome, conteudo, tipo):
    r = amb.cliente.post("/api/v1/videos/importar", files={"arquivo": (nome, conteudo, tipo)}, headers=amb.admin.headers)
    assert r.status_code == 200, r.text
    return r.json()


def test_reimportacao_parcial_mescla_e_mantem_autor(amb):
    c, h = amb.cliente, amb.admin.headers
    autor = amb.cadastrar("Autora", "autora@teste.com")
    amb.criar_video("v1", "sports", caption="legenda", image="/img/v1.png", authorId=autor.id)
    antes = c.get("/api/v1/videos/exportar", headers=h).json()[0]

    # CSV só com id,title: o resto (legenda, capa, nicho, autor) fica.
    _importar(amb, "v.csv", "id,title\nv1,Título do CSV\n", "text/csv")
    depois = c.get("/api/v1/videos/exportar", headers=h).json()[0]
    assert depois == {**antes, "title": "Título do CSV"}

    # Célula vazia (ou só espaços) no CSV também mantém (CSV não limpa campo opcional).
    _importar(amb, "v.csv", "id,title,caption,nicheId\nv1,Título do CSV,,  \n", "text/csv")
    assert c.get("/api/v1/videos/exportar", headers=h).json()[0] == depois

    # JSON sem authorId mantém o autor; null em opcional limpa; null em obrigatório mantém.
    _importar(amb, "v.json", json.dumps([{"id": "v1", "caption": None, "image": None, "title": None}]),
              "application/json")
    final = c.get("/api/v1/videos/exportar", headers=h).json()[0]
    assert final == {**depois, "caption": "", "image": None}
    assert final["authorId"] == autor.id

    # Restauração parcial de um removido também mescla e mantém o autor antigo.
    c.delete("/api/v1/videos/v1", headers=h)
    assert _importar(amb, "v.csv", "id,title\nv1,Voltou\n", "text/csv") == {
        "criados": 0, "atualizados": 0, "restaurados": 1, "erros": []}
    restaurado = c.get("/api/v1/videos/exportar", headers=h).json()[0]
    assert {**restaurado, "publishedAt": None} == {**final, "title": "Voltou", "publishedAt": None}


def test_importar_tem_teto_de_tamanho_e_de_registros(amb, monkeypatch):
    from app.videos import api
    from app.videos.servico import MAX_IMPORTACAO_BYTES

    # Teto de registros reduzido só aqui, para não gravar 1000 vídeos no teste.
    monkeypatch.setattr(api, "MAX_IMPORTACAO_REGISTROS", 3)
    MAX_IMPORTACAO_REGISTROS = 3
    c, h = amb.cliente, amb.admin.headers
    json_h = {**h, "Content-Type": "application/json"}
    grande = b"[" + b" " * MAX_IMPORTACAO_BYTES + b"]"

    # Content-Length declarado acima do teto: recusa sem ler.
    assert c.post("/api/v1/videos/importar", content=grande, headers=json_h).status_code == 413
    # Sem Content-Length (corpo em blocos): o teto vale na leitura.
    blocos = iter([grande[i:i + 65536] for i in range(0, len(grande), 65536)])
    r = c.post("/api/v1/videos/importar", content=blocos, headers=json_h)
    assert r.status_code == 413 and "MB" in r.json()["detail"]
    # Multipart acima do teto também.
    r = c.post("/api/v1/videos/importar", files={"arquivo": ("v.json", grande, "application/json")}, headers=h)
    assert r.status_code == 413

    registro = {"title": "t", "category": "humor", "duration": 5, "communityId": "poli-usp"}
    r = c.post("/api/v1/videos/importar", files={"arquivo": (
        "v.json", json.dumps([registro] * (MAX_IMPORTACAO_REGISTROS + 1)), "application/json")}, headers=h)
    assert r.status_code == 422 and str(MAX_IMPORTACAO_REGISTROS) in r.json()["detail"]
    r = c.post("/api/v1/videos/importar", files={"arquivo": (
        "v.json", json.dumps([registro] * MAX_IMPORTACAO_REGISTROS), "application/json")}, headers=h)
    assert r.status_code == 200 and r.json()["criados"] == MAX_IMPORTACAO_REGISTROS


def test_csv_exportado_neutraliza_formulas_e_volta_igual(amb):
    c, h = amb.cliente, amb.admin.headers
    titulo = '=HYPERLINK("http://x","y")'
    amb.criar_video("-v1", "sports", duracao=7, title=titulo, caption="-menos", image="@img", mediaUrl="+mais")

    r = c.get("/api/v1/videos/exportar", params={"formato": "csv"}, headers=h)
    linha = next(csv.DictReader(io.StringIO(r.text)))
    assert (linha["id"], linha["title"], linha["caption"]) == ("'-v1", "'" + titulo, "'-menos")
    assert (linha["image"], linha["mediaUrl"], linha["duration"]) == ("'@img", "'+mais", "7")

    antes = c.get("/api/v1/videos/exportar", headers=h).json()
    assert antes[0]["title"] == titulo  # o JSON não leva o escape
    _importar(amb, "v.csv", r.text, "text/csv")
    assert c.get("/api/v1/videos/exportar", headers=h).json() == antes

    # No JSON, um "'" do usuário é dado: fica como veio, e sobrevive à ida e volta pelo CSV.
    _importar(amb, "v.json", json.dumps([{"id": "-v1", "title": "'=literal"}, {"id": "-v1b", "title": "''+duas",
              "category": "sports", "duration": 3, "communityId": "poli-usp"}]), "application/json")
    assert c.get("/api/v1/videos/-v1").json()["title"] == "'=literal"
    com_aspas = c.get("/api/v1/videos/exportar", headers=h).json()
    csv_aspas = c.get("/api/v1/videos/exportar", params={"formato": "csv"}, headers=h).text
    assert "''=literal" in csv_aspas and "'''+duas" in csv_aspas
    _importar(amb, "v.csv", csv_aspas, "text/csv")
    assert c.get("/api/v1/videos/exportar", headers=h).json() == com_aspas


def _corpo(video_id, titulo):
    return {"id": video_id, "title": titulo, "category": "sports", "duration": 5, "communityId": "poli-usp"}


def test_post_concorrente_com_mesmo_id_da_409_sem_sobrescrever(amb, monkeypatch):
    from sqlalchemy.orm import Session

    from app.videos.modelo import VideoTabela
    from app.videos.servico import VideoService

    c, h = amb.cliente, amb.admin.headers
    servico = amb.app.state.plataforma.videos

    # (a) o outro POST já COMMITOU quando este vai gravar: antes virava UPDATE silencioso.
    salvar_original = VideoService.salvar_video
    feito = []

    def salvar_com_concorrente(self, **kw):
        if not feito and kw.get("video_id") == "va":
            feito.append(1)
            salvar_original(self, **{**kw, "titulo": "Do outro pedido", "criar": False})
        return salvar_original(self, **kw)

    monkeypatch.setattr(VideoService, "salvar_video", salvar_com_concorrente)
    r = c.post("/api/v1/videos", json=_corpo("va", "Deste pedido"), headers=h)
    assert r.status_code == 409, r.text
    assert c.get("/api/v1/videos/va").json()["title"] == "Do outro pedido"
    monkeypatch.undo()

    # (b) o outro INSERT entra entre o SELECT e o flush deste: IntegrityError vira 409.
    fabrica = amb.app.state.plataforma.fabricas["videos"]
    flush_original = Session.flush
    inserido = []

    def flush_com_concorrente(self, *a, **kw):
        novos = [o for o in self.new if isinstance(o, VideoTabela) and o.id == "vb"]
        if novos and not inserido:
            inserido.append(1)
            with fabrica.begin() as outra:
                outra.add(VideoTabela(id="vb", autor_id=novos[0].autor_id, comunidade_id="poli-usp",
                                      titulo="Do outro INSERT", legenda="", categoria="sports",
                                      duracao_segundos=5, status="publicado", publicado_em=novos[0].publicado_em))
        return flush_original(self, *a, **kw)

    monkeypatch.setattr(Session, "flush", flush_com_concorrente)
    r = c.post("/api/v1/videos", json=_corpo("vb", "Deste pedido"), headers=h)
    monkeypatch.undo()
    assert r.status_code == 409, r.text
    assert inserido and servico.get_video("vb").title == "Do outro INSERT"

    # Id removido continua podendo ser restaurado pelo POST.
    assert c.delete("/api/v1/videos/vb", headers=h).status_code == 204
    assert c.post("/api/v1/videos", json=_corpo("vb", "Restaurado"), headers=h).status_code == 201


def test_importar_com_conflito_de_id_vira_erro_da_linha(amb, monkeypatch):
    from sqlalchemy.exc import IntegrityError

    from app.videos.servico import VideoService

    gravar_original = VideoService._gravar

    def gravar_com_conflito(self, d, **kw):
        if d["id"] == "disputado":
            raise IntegrityError("INSERT", {}, Exception("UNIQUE constraint failed: video.id"))
        return gravar_original(self, d, **kw)

    monkeypatch.setattr(VideoService, "_gravar", gravar_com_conflito)
    registros = [{"id": "disputado", "title": "A", "category": "x", "duration": 5, "communityId": "poli-usp"},
                 {"id": "livre", "title": "B", "category": "x", "duration": 5, "communityId": "poli-usp"}]
    r = amb.cliente.post("/api/v1/videos/importar", content=json.dumps(registros),
                         headers={**amb.admin.headers, "Content-Type": "application/json"})
    assert r.status_code == 200
    assert r.json()["criados"] == 1
    assert r.json()["erros"] == [{"linha": 1, "id": "disputado",
                                  "mensagem": "id criado por outra operação; tente de novo"}]


def test_importar_published_at_numerico_vira_erro_da_linha(amb):
    registros = [{"id": "epoch", "title": "A", "category": "x", "duration": 5, "communityId": "poli-usp",
                  "publishedAt": 1732900000},
                 {"id": "ok", "title": "B", "category": "x", "duration": 5, "communityId": "poli-usp"}]
    r = _importar(amb, "v.json", json.dumps(registros), "application/json")
    assert r["criados"] == 1
    assert r["erros"] == [{"linha": 1, "id": "epoch", "mensagem": "publishedAt deve estar em ISO-8601."}]
    assert amb.cliente.get("/api/v1/videos/epoch").status_code == 404


def test_importar_json_aninhado_demais_da_422(amb):
    r = amb.cliente.post("/api/v1/videos/importar", content=b"[" * 100000,
                         headers={**amb.admin.headers, "Content-Type": "application/json"})
    assert r.status_code == 422 and "JSON inválido" in r.text


def test_post_restaurando_removido_mantem_autor(amb):
    c, h = amb.cliente, amb.admin.headers
    autor = amb.cadastrar("Autora", "autora@teste.com")
    amb.criar_video("v1", "sports", authorId=autor.id)
    assert c.delete("/api/v1/videos/v1", headers=h).status_code == 204
    corpo = {"id": "v1", "title": "Volta", "category": "sports", "duration": 5, "communityId": "poli-usp"}
    assert c.post("/api/v1/videos", json=corpo, headers=h).status_code == 201
    assert c.get("/api/v1/videos/exportar", headers=h).json()[0]["authorId"] == autor.id


def test_exportar_ignora_rascunho(amb):
    amb.criar_video("v1", "sports")
    with amb.app.state.plataforma.videos._fabrica.begin() as sessao:
        sessao.get(VideoTabela, "v1").status = "rascunho"
    assert amb.cliente.get("/api/v1/videos/exportar", headers=amb.admin.headers).json() == []


def test_importar_falha_inesperada_na_gravacao_nao_para_o_lote(amb, monkeypatch):
    from app.videos.servico import VideoService

    gravar_original = VideoService._gravar

    def gravar(self, d, **kw):
        if d["id"] == "quebra":
            raise TypeError("tipo inesperado")
        return gravar_original(self, d, **kw)

    monkeypatch.setattr(VideoService, "_gravar", gravar)
    registros = [{"id": i, "title": i, "category": "x", "duration": 5, "communityId": "poli-usp"}
                 for i in ("quebra", "segue")]
    r = _importar(amb, "v.json", json.dumps(registros), "application/json")
    assert r["criados"] == 1
    assert r["erros"] == [{"linha": 1, "id": "quebra", "mensagem": "não foi possível gravar este registro"}]


def test_importar_falha_dentro_da_transacao_desfaz_so_a_linha(amb, monkeypatch):
    servico = amb.app.state.plataforma.videos
    registrar_original = servico._outbox.registrar

    def registrar(sessao, tipo, chave, *a, **kw):
        if chave == "quebra":
            raise TypeError("falha no outbox")
        return registrar_original(sessao, tipo, chave, *a, **kw)

    monkeypatch.setattr(servico._outbox, "registrar", registrar)
    registros = [{"id": i, "title": i, "category": "x", "duration": 5, "communityId": "poli-usp"}
                 for i in ("quebra", "segue")]
    r = _importar(amb, "v.json", json.dumps(registros), "application/json")
    assert r["criados"] == 1 and r["erros"][0]["id"] == "quebra"
    with servico._fabrica() as sessao:
        assert sessao.get(VideoTabela, "quebra") is None  # INSERT já feito (flush) foi desfeito
        assert sessao.get(VideoTabela, "segue").status == "publicado"
