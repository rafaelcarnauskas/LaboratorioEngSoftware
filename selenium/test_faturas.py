import json
import os
import sys
import unittest
import urllib.request
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

_PASTA_SELENIUM = str(Path(__file__).resolve().parent)
if _PASTA_SELENIUM not in sys.path:
    sys.path.insert(0, _PASTA_SELENIUM)

from apoio_sessao import URL_API, _post_json, criar_video_teste, email_unico, gravar_sessao, montar_sessao, obter_sessao_via_api  # noqa: E402


# F4 (tarifação + pagamento simulado). Exige frontend, Backend e o administrador de demonstração,
# que cria dois vídeos de 5 min só de cadastro para o teste (removidos no fim). Usuário novo a cada rodada: o consumo começa vazio. As visualizações vão
# pela rota que o Finds usa (POST /historico/visualizacoes); a caixa de saída é conferida
# como o usuário de demonstração, que é administrador do sistema.
URL_APP = os.environ.get("URL_APP", "http://localhost:5173")


def api(sessao, metodo, caminho, corpo=None):
    pedido = urllib.request.Request(
        URL_API + caminho, method=metodo,
        data=None if corpo is None else json.dumps(corpo).encode(),
        headers={"Authorization": f"Bearer {sessao['token']}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(pedido, timeout=10) as resposta:
        return json.loads(resposta.read() or "null")


class TestFaturas(unittest.TestCase):
    def setUp(self):
        self.email = email_unico("fatura")
        status, resposta = _post_json("/auth/cadastro", {
            "name": "Teste Faturas", "email": self.email, "password": "senha12345"})
        self.assertEqual(status, 201)
        self.sessao = montar_sessao(resposta)
        self.completo = criar_video_teste(self, "sports")["id"]
        self.parcial = criar_video_teste(self, "tips")["id"]

        options = webdriver.ChromeOptions()
        options.add_argument("--window-size=1920,1080")
        if os.environ.get("HEADLESS") == "1":
            options.add_argument("--headless=new")
        self.driver = webdriver.Chrome(options=options)
        self.addCleanup(self.driver.quit)
        self.wait = WebDriverWait(self.driver, 10)
        self.driver.get(URL_APP)
        gravar_sessao(self.driver, self.sessao)

    def regiao(self, nome):
        return self.wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, f'[aria-label="{nome}"]')))

    def botao(self, texto):
        return self.wait.until(EC.element_to_be_clickable((By.XPATH, f"//button[normalize-space()='{texto}']")))

    def test_assiste_fecha_paga_por_pix_e_envia_por_email(self):
        titulos = {v["id"]: v["title"] for v in api(self.sessao, "GET", "/videos")}
        for video_id, segundos in ((self.completo, 300), (self.parcial, 60)):
            api(self.sessao, "POST", "/historico/visualizacoes", {"findId": video_id, "seconds": segundos})
        previa = api(self.sessao, "GET", "/cobranca/consumo")
        self.assertEqual([(i["videoId"], i["classe"]) for i in previa["itens"]],
                         [(self.completo, "completo"), (self.parcial, "parcial")])

        self.driver.get(f"{URL_APP}/profile/faturas")
        self.wait.until(EC.text_to_be_present_in_element(
            (By.CSS_SELECTOR, '[aria-label="Consumo em aberto"]'), titulos[self.completo]))
        self.botao("Fechar fatura").click()
        self.wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, 'section[aria-label^="Fatura "]')))

        [resumo] = api(self.sessao, "GET", "/cobranca/faturas")
        fatura = api(self.sessao, "GET", f"/cobranca/faturas/{resumo['id']}")
        detalhe = self.regiao(f"Fatura {fatura['competencia']}")
        for trecho in (titulos[self.completo], titulos[self.parcial], "completo", "parcial", "Pendente",
                       fatura["boleto"]["linhaDigitavel"], fatura["pix"]["payload"]):
            self.assertIn(trecho, detalhe.text)
        qr = self.wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, 'img[alt="QR code PIX"]')))
        self.assertTrue(qr.get_attribute("src").startswith("blob:"))

        self.botao("Enviar por e-mail").click()
        self.wait.until(EC.text_to_be_present_in_element((By.CSS_SELECTOR, '.videos-page [role="status"]'), self.email))
        self.botao("Simular pagamento (PIX)").click()
        self.wait.until(EC.text_to_be_present_in_element(
            (By.CSS_SELECTOR, f'[aria-label="Fatura {fatura["competencia"]}"]'), "Paga por PIX"))
        self.assertEqual(api(self.sessao, "GET", f"/cobranca/faturas/{fatura['id']}")["status"], "paga")

        # Caixa de saída (admin): a fatura com boleto/PIX e o recibo do pagamento.
        caixa = api(obter_sessao_via_api(), "GET", "/cobranca/caixa-de-saida")
        meus = [e for e in caixa if e["faturaId"] == fatura["id"]]
        self.assertEqual(sorted(e["assunto"].split(" ")[0] for e in meus), ["Fatura", "Recibo"])
        self.assertTrue(all(e["para"] == self.email for e in meus))
        enviado = next(e for e in meus if e["assunto"].startswith("Fatura"))
        for trecho in (titulos[self.completo], fatura["boleto"]["linhaDigitavel"], fatura["pix"]["payload"], "<svg"):
            self.assertIn(trecho, enviado["corpo"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
