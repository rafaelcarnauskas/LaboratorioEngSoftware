"""F4 etapa 2: tarifa, faturas, boleto e PIX simulados."""

from datetime import date

import pytest

from app.cobranca import pagamento
from app.cobranca.servico import ServicoCobranca, classe


def test_pix_crc16_e_payload_do_manual_do_bcb():
    assert pagamento.crc16_ccitt("123456789") == "29B1"  # vetor de verificação do CRC-16/CCITT-FALSE
    assert pagamento.payload_pix("123e4567-e12b-12d1-a456-426655440000", None, "Fulano de Tal", "BRASILIA", "***") == (
        "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR"
        "5913Fulano de Tal6008BRASILIA62070503***63041D3D")


def test_boleto_dv_e_linha_digitavel_do_exemplo_febraban():
    codigo = "00193373700000001000500940144816060680935031"
    assert pagamento.dv_modulo_11(codigo[:4] + codigo[5:]) == 3
    assert pagamento.linha_digitavel(codigo) == "00190.50095 40144.816069 06809.350314 3 37370000000100"
    assert pagamento.fator_vencimento(date(2000, 7, 3)) == "1000"
    assert pagamento.fator_vencimento(date(2025, 2, 22)) == "1000"  # recomeço depois de 9999


@pytest.mark.parametrize("segundos, esperado", [(29, "clicado"), (30, "parcial"), (269, "parcial"), (270, "completo")])
def test_classes_pelos_limiares(segundos, esperado):
    assert classe(segundos, 300) == esperado


def _fechar(amb, usuario):
    return amb.cliente.post("/api/v1/cobranca/faturas", headers=usuario.headers)


def test_tarifa_previa_e_fatura_com_boleto_e_pix(amb):
    for vid in ("v1", "v2", "v3"):
        amb.criar_video(vid, "sports")  # 300 s
    ana = amb.cadastrar("Ana", "ana@teste.com")
    c, h = amb.cliente, ana.headers
    assert c.get("/api/v1/cobranca/tarifas", headers=h).json() == {
        "parcialCentavos": 10, "completoCentavos": 30, "minutoCentavos": 1}
    assert _fechar(amb, ana).status_code == 422

    amb.assistir(ana, "v1", 200)
    amb.assistir(ana, "v1", 100)  # soma: completo
    amb.assistir(ana, "v2", 60)   # parcial
    amb.assistir(ana, "v3", 10)   # clicado
    previa = c.get("/api/v1/cobranca/consumo", headers=h).json()
    assert [(i["videoId"], i["segundos"], i["classe"], i["valorCentavos"]) for i in previa["itens"]] == [
        ("v1", 300, "completo", 30), ("v2", 60, "parcial", 10), ("v3", 10, "clicado", 0)]
    assert (previa["minutos"], previa["servicoCentavos"], previa["totalCentavos"]) == (6, 6, 46)

    r = _fechar(amb, ana)
    assert r.status_code == 201
    f = r.json()
    assert (f["status"], f["totalCentavos"], f["itens"]) == ("pendente", 46, previa["itens"])
    assert len(f["competencia"]) == 7 and f["vencimento"] == f["boleto"]["vencimento"]
    codigo = f["boleto"]["codigoBarras"]
    assert len(codigo) == 44 and codigo.startswith("9999") and codigo[9:19] == "0000000046"
    assert pagamento.dv_modulo_11(codigo[:4] + codigo[5:]) == int(codigo[4])
    assert f["boleto"]["linhaDigitavel"] == pagamento.linha_digitavel(codigo)
    payload = f["pix"]["payload"]
    assert "54040.46" in payload and payload[-4:] == pagamento.crc16_ccitt(payload[:-4])

    assert c.get("/api/v1/cobranca/consumo", headers=h).json()["itens"] == []
    assert _fechar(amb, ana).status_code == 422
    assert [x["id"] for x in c.get("/api/v1/cobranca/faturas", headers=h).json()] == [f["id"]]
    svg = c.get(f"/api/v1/cobranca/faturas/{f['id']}/pix.svg", headers=h)
    assert svg.status_code == 200 and svg.headers["content-type"].startswith("image/svg+xml") and "<svg" in svg.text


def test_classe_por_video_dentro_da_fatura(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    amb.assistir(ana, "v1", 150)
    primeira = _fechar(amb, ana).json()
    amb.assistir(ana, "v1", 150)
    segunda = _fechar(amb, ana).json()
    assert [i["classe"] for i in primeira["itens"] + segunda["itens"]] == ["parcial", "parcial"]


def test_video_removido_depois_de_assistir_continua_na_fatura(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    amb.assistir(ana, "v1", 300)
    assert amb.cliente.delete("/api/v1/videos/v1", headers=amb.admin.headers).status_code == 204
    f = _fechar(amb, ana).json()
    assert [(i["titulo"], i["classe"]) for i in f["itens"]] == [("Vídeo v1", "completo")]


def test_fatura_alheia_404_e_sem_sessao_401(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    bruno = amb.cadastrar("Bruno", "bruno@teste.com")
    amb.assistir(ana, "v1", 100)
    fid = _fechar(amb, ana).json()["id"]
    c = amb.cliente
    for caminho in (f"/api/v1/cobranca/faturas/{fid}", f"/api/v1/cobranca/faturas/{fid}/pix.svg",
                    "/api/v1/cobranca/faturas/nao-e-uuid"):
        assert c.get(caminho, headers=bruno.headers).status_code == 404
    assert c.get("/api/v1/cobranca/faturas", headers=bruno.headers).json() == []
    for caminho in ("/api/v1/cobranca/tarifas", "/api/v1/cobranca/consumo", "/api/v1/cobranca/faturas"):
        assert c.get(caminho).status_code == 401
    assert c.post("/api/v1/cobranca/faturas").status_code == 401


def test_fechamento_concorrente_da_409_e_nao_cobra_duas_vezes(amb, monkeypatch):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    amb.assistir(ana, "v1", 100)
    servico = amb.app.state.plataforma.cobranca
    abertos_original = ServicoCobranca._abertos
    disparou = []

    def abertos_com_concorrente(self, sessao, usuario_id):
        linhas = abertos_original(self, sessao, usuario_id)
        if not disparou:  # o outro fechamento termina entre a leitura e o UPDATE deste
            disparou.append(True)
            servico.fechar(usuario_id, linhas[0].registrado_em)
        return linhas

    monkeypatch.setattr(ServicoCobranca, "_abertos", abertos_com_concorrente)
    r = _fechar(amb, ana)
    monkeypatch.undo()
    assert r.status_code == 409, r.text
    faturas = amb.cliente.get("/api/v1/cobranca/faturas", headers=ana.headers).json()
    assert len(faturas) == 1 and faturas[0]["totalCentavos"] == 11
