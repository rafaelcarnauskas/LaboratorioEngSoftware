"""F4 etapa 3: pagamento simulado, e-mail na caixa de saída e SMTP opcional."""

from app.autenticacao.modelo import Usuario
from app.cobranca import correio
from app.cobranca.correio import Correio


def _fatura(amb, nome="Ana", email="ana@teste.com", segundos=300):
    amb.criar_video("v1", "sports")
    u = amb.cadastrar(nome, email)
    amb.assistir(u, "v1", segundos)
    r = amb.cliente.post("/api/v1/cobranca/faturas", headers=u.headers)
    assert r.status_code == 201, r.text
    return u, r.json()


class SMTPFalso:
    enviados = []

    def __init__(self, host, port, timeout=None):
        self.host = host

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def send_message(self, mensagem):
        SMTPFalso.enviados.append((self.host, mensagem["To"], mensagem["Subject"]))


def test_total_zero_da_422_e_deixa_o_consumo_aberto(amb):
    amb.criar_video("v1", "sports")
    ana = amb.cadastrar("Ana", "ana@teste.com")
    amb.assistir(ana, "v1", 10)  # clicado e menos de 1 min
    r = amb.cliente.post("/api/v1/cobranca/faturas", headers=ana.headers)
    assert r.status_code == 422 and "Nada a cobrar" in r.text
    assert len(amb.cliente.get("/api/v1/cobranca/consumo", headers=ana.headers).json()["itens"]) == 1


def test_pagar_duas_vezes_da_409_e_fatura_alheia_404(amb):
    ana, f = _fatura(amb)
    bruno = amb.cadastrar("Bruno", "bruno@teste.com")
    c, url = amb.cliente, f"/api/v1/cobranca/faturas/{f['id']}"
    assert c.post(f"{url}/pagamento", json={"forma": "cheque"}, headers=ana.headers).status_code == 422
    assert c.post(f"{url}/pagamento", json={"forma": "pix"}, headers=bruno.headers).status_code == 404
    assert c.post(f"{url}/email", headers=bruno.headers).status_code == 404
    r = c.post(f"{url}/pagamento", json={"forma": "pix"}, headers=ana.headers)
    assert r.status_code == 200 and (r.json()["status"], r.json()["forma"]) == ("paga", "pix") and r.json()["pagaEm"]
    assert c.post(f"{url}/pagamento", json={"forma": "boleto"}, headers=ana.headers).status_code == 409
    assert c.get(url, headers=ana.headers).json()["forma"] == "pix"


def test_email_tem_itens_linha_digitavel_e_pix_e_caixa_so_admin(amb, monkeypatch):
    SMTPFalso.enviados = []
    monkeypatch.setattr(correio.smtplib, "SMTP", SMTPFalso)
    ana, f = _fatura(amb)
    c = amb.cliente
    assert c.post(f"/api/v1/cobranca/faturas/{f['id']}/email", headers=ana.headers).json() == {
        "para": "ana@teste.com", "smtp": False}
    assert SMTPFalso.enviados == []  # sem SMTP_HOST, não chama o SMTP

    assert c.get("/api/v1/cobranca/caixa-de-saida", headers=ana.headers).status_code == 403
    assert c.get("/api/v1/cobranca/caixa-de-saida").status_code == 401
    [email] = c.get("/api/v1/cobranca/caixa-de-saida", headers=amb.admin.headers).json()
    assert (email["para"], email["faturaId"], email["smtp"]) == ("ana@teste.com", f["id"], False)
    corpo = email["corpo"]
    for trecho in ("Vídeo v1", "300 s", "completo", "R$ 0,30", "5 min", "R$ 0,35",
                   f["boleto"]["linhaDigitavel"], f["pix"]["payload"], "<svg"):
        assert trecho in corpo, trecho


def test_smtp_configurado_envia_e_recibo_do_pagamento(amb, monkeypatch):
    SMTPFalso.enviados = []
    monkeypatch.setattr(correio.smtplib, "SMTP", SMTPFalso)
    amb.app.state.plataforma.cobranca.correio = Correio(host="smtp.teste")
    ana, f = _fatura(amb)
    r = amb.cliente.post(f"/api/v1/cobranca/faturas/{f['id']}/pagamento", json={"forma": "boleto"}, headers=ana.headers)
    assert r.status_code == 200
    assert SMTPFalso.enviados == [("smtp.teste", "ana@teste.com", f"Recibo da fatura {f['competencia']}")]
    [recibo] = amb.cliente.get("/api/v1/cobranca/caixa-de-saida", headers=amb.admin.headers).json()
    assert recibo["smtp"] is True and "por BOLETO" in recibo["corpo"]
    assert f["boleto"]["linhaDigitavel"] not in recibo["corpo"] and "<svg" not in recibo["corpo"]


def test_recibo_gravado_na_mesma_transacao_do_pagamento(amb, monkeypatch):
    from app.cobranca.servico import ServicoCobranca

    ana, f = _fatura(amb)

    def falhar(*_a, **_kw):
        raise RuntimeError("caixa de saída fora")

    monkeypatch.setattr(ServicoCobranca, "_gravar_email", staticmethod(falhar))
    url = f"/api/v1/cobranca/faturas/{f['id']}"
    try:
        amb.cliente.post(f"{url}/pagamento", json={"forma": "pix"}, headers=ana.headers)
    except RuntimeError:
        pass
    monkeypatch.undo()
    assert amb.cliente.get(url, headers=ana.headers).json()["status"] == "pendente"


def test_usuario_removido_apaga_faturas_e_emails(amb):
    ana, f = _fatura(amb)
    assert amb.cliente.post(f"/api/v1/cobranca/faturas/{f['id']}/email", headers=ana.headers).status_code == 200
    with amb.app.state.session_local() as db:
        db.delete(db.get(Usuario, ana.id))
        db.commit()
    assert amb.cliente.get("/api/v1/cobranca/caixa-de-saida", headers=amb.admin.headers).json() == []
    servico = amb.app.state.plataforma.cobranca
    assert servico.listar(ana.id) == []
