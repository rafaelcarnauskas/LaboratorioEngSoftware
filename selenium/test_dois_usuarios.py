import json
import os
import sys
import unittest
import urllib.request
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select, WebDriverWait

_PASTA_SELENIUM = str(Path(__file__).resolve().parent)
if _PASTA_SELENIUM not in sys.path:
    sys.path.insert(0, _PASTA_SELENIUM)

from apoio_sessao import URL_API, criar_video_teste, email_unico  # noqa: E402


# F6 (slide, item 1): dois usuários ao mesmo tempo, em dois navegadores. Cadastro pela tela com
# objetivos diferentes; assistir e avaliar pela API (as mesmas rotas que Finds e estrelas usam);
# cada um abre "Meu painel" e vê só os próprios números. Exige frontend, Backend e o seed.
URL_APP = os.environ.get("URL_APP", "http://localhost:5173")


class TestDoisUsuarios(unittest.TestCase):
    def navegador(self):
        options = webdriver.ChromeOptions()
        options.add_argument("--window-size=1400,1000")
        if os.environ.get("HEADLESS") == "1":
            options.add_argument("--headless=new")
        driver = webdriver.Chrome(options=options)
        self.addCleanup(driver.quit)
        return driver, WebDriverWait(driver, 15)

    def cadastrar(self, driver, wait, nome, objetivo):
        driver.get(URL_APP)
        wait.until(EC.element_to_be_clickable((By.CSS_SELECTOR, '[data-testid="ir-para-cadastro"]'))).click()
        wait.until(EC.visibility_of_element_located((By.ID, "signup-name"))).send_keys(nome)
        driver.find_element(By.ID, "signup-email").send_keys(email_unico(nome.lower()))
        for campo in ("signup-password", "signup-confirm-password"):
            driver.find_element(By.ID, campo).send_keys("senhaforte1")
        Select(driver.find_element(By.ID, "signup-objective")).select_by_value(objetivo)
        driver.find_element(By.CSS_SELECTOR, '[data-testid="cadastro-criar"]').click()
        wait.until(EC.visibility_of_element_located((By.XPATH, f"//h1[contains(normalize-space(.), 'Olá, {nome}')]")))
        return driver.execute_script("return JSON.parse(localStorage.getItem('choosen.session')).token")

    def api(self, token, metodo, caminho, corpo):
        pedido = urllib.request.Request(URL_API + caminho, method=metodo, data=json.dumps(corpo).encode(),
                                        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        with urllib.request.urlopen(pedido, timeout=10) as resposta:
            return resposta.status

    def painel(self, driver, wait):
        driver.get(f"{URL_APP}/profile/painel")
        textos = {}
        for nome in ("Objetivo", "Vídeos vistos", "Avaliações", "Categorias preferidas"):
            cartao = wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, f'section[aria-label="{nome}"]')))
            wait.until(lambda d: cartao.get_attribute("aria-busy") == "false")
            textos[nome] = cartao.text
        return textos

    def test_dois_usuarios_cada_um_ve_o_proprio_painel(self):
        ana, espera_ana = self.navegador()
        bruno, espera_bruno = self.navegador()
        token_ana = self.cadastrar(ana, espera_ana, "Ana", "aprender")
        token_bruno = self.cadastrar(bruno, espera_bruno, "Bruno", "entreter")
        dica, humor, fofo = (criar_video_teste(self, c)["id"] for c in ("tips", "humor", "cute"))

        self.api(token_ana, "POST", "/historico/visualizacoes", {"findId": dica, "seconds": 300})
        self.api(token_ana, "PUT", f"/videos/{dica}/avaliacao", {"nota": 5, "comentario": "ótima dica"})
        for video_id, segundos in ((humor, 300), (fofo, 60)):
            self.api(token_bruno, "POST", "/historico/visualizacoes", {"findId": video_id, "seconds": segundos})
        self.api(token_bruno, "PUT", f"/videos/{humor}/avaliacao", {"nota": 4})
        self.api(token_bruno, "PUT", f"/videos/{fofo}/avaliacao", {"nota": 2})

        p_ana, p_bruno = self.painel(ana, espera_ana), self.painel(bruno, espera_bruno)
        self.assertIn("Aprender algo rápido", p_ana["Objetivo"])
        self.assertIn("Me divertir", p_bruno["Objetivo"])
        self.assertIn("1 vídeo ·", p_ana["Vídeos vistos"])
        self.assertIn("2 vídeos ·", p_bruno["Vídeos vistos"])
        self.assertIn("1 avaliação · média dada 5,0★", p_ana["Avaliações"])
        self.assertIn("2 avaliações · média dada 3,0★", p_bruno["Avaliações"])
        self.assertIn("Dicas", p_ana["Categorias preferidas"])
        self.assertNotIn("Humor", p_ana["Categorias preferidas"])
        self.assertIn("Humor", p_bruno["Categorias preferidas"])
        self.assertNotIn("Dicas", p_bruno["Categorias preferidas"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
