import os
import sys
import unittest
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

# Garante que `apoio_sessao` (nesta mesma pasta) seja importável também quando o
# arquivo é carregado por run_all.py ou por outro runner a partir de outra pasta.
_PASTA_SELENIUM = str(Path(__file__).resolve().parent)
if _PASTA_SELENIUM not in sys.path:
    sys.path.insert(0, _PASTA_SELENIUM)

from apoio_sessao import entrar_via_api  # noqa: E402


# O app precisa estar rodando (npm run dev na pasta frontend).
URL_APP = os.environ.get("URL_APP", "http://localhost:5173")
URL_FINDS = f"{URL_APP}/?tela=finds&categoria=sports"

PRIMEIRO_FIND = '[data-find-id="sports-1"]'
SEGUNDO_FIND = '[data-find-id="sports-2"]'


class TestFinds(unittest.TestCase):
    def setUp(self):
        options = webdriver.ChromeOptions()
        options.add_argument("--window-size=1920,1080")
        if os.environ.get("HEADLESS") == "1":
            options.add_argument("--headless=new")

        # Selenium Manager procura ou gerencia o driver do navegador.
        self.driver = webdriver.Chrome(options=options)
        self.addCleanup(self.driver.quit)
        self.wait = WebDriverWait(self.driver, 10)

        # Começa já logado: faz o login real do usuário de demonstração no
        # Backend (POST /auth/login), grava {token, expiresAt, user} em
        # choosen.session e abre os Finds, para pular a tela de login (testada em
        # test_login.py). Exige o Backend rodando e o usuário semeado.
        entrar_via_api(self.driver, URL_APP)
        self.driver.get(URL_FINDS)

        # Aguarda a tela de loading sumir e o primeiro vídeo aparecer.
        self.wait.until(
            EC.visibility_of_element_located((By.CSS_SELECTOR, PRIMEIRO_FIND))
        )

    def abrir_comentarios(self, find):
        botao = find.find_element(By.CSS_SELECTOR, '[data-testid="abrir-comentarios"]')
        botao.click()
        return self.wait.until(
            EC.visibility_of_element_located((By.ID, "comentario-sports-1"))
        )

    def test_publica_comentario_e_exibe_confirmacao(self):
        find = self.driver.find_element(By.CSS_SELECTOR, PRIMEIRO_FIND)
        campo_comentario = self.abrir_comentarios(find)

        contador = find.find_element(By.CSS_SELECTOR, '[data-testid="abrir-comentarios"] span')
        antes = int(contador.text)
        campo_comentario.send_keys("Que jogo!")
        find.find_element(By.CSS_SELECTOR, '[data-testid="acao-principal"]').click()

        mensagem = self.wait.until(
            EC.visibility_of_element_located(
                (By.CSS_SELECTOR, f'{PRIMEIRO_FIND} [role="status"]')
            )
        )
        self.assertEqual(mensagem.text, "Comentário publicado.")

        # O comentário vai para o servidor e entra no topo, com o @ de quem está logado
        # (os anteriores, de outras rodadas, continuam abaixo).
        comentarios = find.find_elements(
            By.CSS_SELECTOR, '[data-testid="lista-comentarios"] li'
        )
        self.assertGreaterEqual(len(comentarios), 1)
        self.assertTrue(comentarios[0].text.startswith("victor Que jogo!"), comentarios[0].text)

        # Com a API real, o contador vem do Backend: só cresce um.
        self.assertEqual(int(contador.text), antes + 1)

        self.assertEqual(campo_comentario.get_attribute("value"), "")

    def test_comentario_vazio_exibe_mensagem_de_erro(self):
        find = self.driver.find_element(By.CSS_SELECTOR, PRIMEIRO_FIND)
        campo_comentario = self.abrir_comentarios(find)

        seletor_itens = '[data-testid="lista-comentarios"] li'
        antes = len(find.find_elements(By.CSS_SELECTOR, seletor_itens))
        find.find_element(By.CSS_SELECTOR, '[data-testid="acao-principal"]').click()

        mensagem = self.wait.until(
            EC.visibility_of_element_located(
                (By.CSS_SELECTOR, f'{PRIMEIRO_FIND} [role="alert"]')
            )
        )
        self.assertEqual(mensagem.text, "Escreva um comentário antes de publicar.")
        self.assertEqual(campo_comentario.get_attribute("aria-invalid"), "true")

        # Nenhum comentário foi adicionado.
        self.assertEqual(len(find.find_elements(By.CSS_SELECTOR, seletor_itens)), antes)

    def test_seta_para_baixo_mostra_proximo_video(self):
        self.driver.find_element(By.TAG_NAME, "body").send_keys(Keys.ARROW_DOWN)

        # O segundo vídeo precisa encaixar no topo do feed, sem a barra do template.
        segundo_find = self.driver.find_element(By.CSS_SELECTOR, SEGUNDO_FIND)
        self.wait.until(
            lambda driver: abs(segundo_find.rect["y"]) <= 2
        )
        self.assertTrue(segundo_find.is_displayed())


if __name__ == "__main__":
    unittest.main(verbosity=2)
