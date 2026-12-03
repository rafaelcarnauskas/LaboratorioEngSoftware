"""Criação e edição de comunidades pelo administrador do sistema."""

from app.infraestrutura.catalogo import COMUNIDADE_PUBLICA


def test_admin_cria_comunidade_e_ela_chega_ao_banco_compartilhado(amb):
    c, h = amb.cliente, amb.admin.headers
    r = c.post("/api/v1/comunidades", headers=h,
               json={"nome": "Música da Poli", "descricao": "Bandas e corais.", "nichos": ["Coral", "Bandas", "coral"]})
    assert r.status_code == 201, r.text
    corpo = r.json()
    assert corpo["id"] == "musica-da-poli" and corpo["quantidade_membros"] == 0
    assert [n["nome"] for n in corpo["nichos"]] == ["Bandas", "Coral"] or len(corpo["nichos"]) == 2
    assert {n["id"] for n in corpo["nichos"]} == {"musica-da-poli-coral", "musica-da-poli-bandas"}
    assert "musica-da-poli" in [x["id"] for x in c.get("/api/v1/comunidades", headers=h).json()]
    publica = amb.app.state.plataforma.clientes["videos"].obter(COMUNIDADE_PUBLICA, "musica-da-poli")
    assert publica is not None and publica["nome"] == "Música da Poli"

    # Mesmo nome (sem diferença de maiúsculas) é recusado.
    assert c.post("/api/v1/comunidades", headers=h, json={"nome": "música da poli"}).status_code == 409
    assert c.post("/api/v1/comunidades", headers=h, json={"nome": "!!"}).status_code == 422


def test_editar_mantem_id_dos_nichos_existentes(amb):
    c, h = amb.cliente, amb.admin.headers
    antes = c.get("/api/v1/comunidades/poli-usp", headers=h).json()
    r = c.put("/api/v1/comunidades/poli-usp", headers=h,
              json={"nome": "Poli USP", "descricao": "Nova descrição", "nichos": ["Basquete", "Natação"]})
    assert r.status_code == 200, r.text
    nichos = {n["nome"]: n["id"] for n in r.json()["nichos"]}
    assert nichos["Basquete"] == "basquete" and nichos["Natação"] == "poli-usp-natacao"
    assert r.json()["descricao"] == "Nova descrição" and antes["descricao"] != "Nova descrição"
    assert c.put("/api/v1/comunidades/nao-existe", headers=h, json={"nome": "X y"}).status_code == 404
    assert c.put("/api/v1/comunidades/poli-usp", headers=h, json={"nome": "Vida de Pet"}).status_code == 409


def test_quem_nao_e_admin_nao_cria_nem_edita(amb):
    ana = amb.cadastrar("Ana", "ana@teste.com")
    c = amb.cliente
    assert c.post("/api/v1/comunidades", headers=ana.headers, json={"nome": "Minha"}).status_code == 403
    assert c.put("/api/v1/comunidades/poli-usp", headers=ana.headers, json={"nome": "Poli"}).status_code == 403
    assert c.post("/api/v1/comunidades", json={"nome": "Minha"}).status_code == 401
