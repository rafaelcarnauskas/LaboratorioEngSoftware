import os
import sys
import unittest
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

_PASTA_SELENIUM = str(Path(__file__).resolve().parent)
if _PASTA_SELENIUM not in sys.path:
    sys.path.insert(0, _PASTA_SELENIUM)

from apoio_sessao import entrar_via_api  # noqa: E402


# Exige frontend (npm run dev) e Backend com a avaliação de vídeos (F1).
URL_APP = os.environ.get("URL_APP", "http://localhost:5173")
URL_FINDS = f"{URL_APP}/?tela=finds&categoria=sports"

PRIMEIRO_FIND = '[data-find-id="sports-1"]'


class TestAvaliacao(unittest.TestCase):
    def setUp(self):
        options = webdriver.ChromeOptions()
        options.add_argument("--window-size=1920,1080")
        if os.environ.get("HEADLESS") == "1":
            options.add_argument("--headless=new")

        self.driver = webdriver.Chrome(options=options)
        self.addCleanup(self.driver.quit)
        self.wait = WebDriverWait(self.driver, 10)

        entrar_via_api(self.driver, URL_APP)
        self.driver.get(URL_FINDS)
        self.wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, PRIMEIRO_FIND)))

    def esperar_envio(self, find):
        self.wait.until(lambda driver: find.find_element(
            By.CSS_SELECTOR, '[role="radiogroup"]'
        ).get_attribute("aria-busy") == "false")

    def test_avalia_video_e_aparece_em_minhas_avaliacoes(self):
        find = self.driver.find_element(By.CSS_SELECTOR, PRIMEIRO_FIND)
        find.find_element(By.CSS_SELECTOR, '[role="radio"][aria-label="4 estrelas"]').click()

        self.wait.until(
            lambda driver: find.find_element(
                By.CSS_SELECTOR, '[role="radio"][aria-label="4 estrelas"]'
            ).get_attribute("aria-checked") == "true"
        )
        # A estrela acende na hora (otimista): espera o servidor confirmar antes de sair da tela.
        self.esperar_envio(find)
        resumo = find.find_element(By.CSS_SELECTOR, '[data-testid="avaliacao-resumo"]').text
        self.assertIn("avalia", resumo)

        self.driver.get(f"{URL_APP}/profile/ratings")
        lista = self.wait.until(
            EC.visibility_of_element_located((By.CSS_SELECTOR, '[aria-label="Avaliações feitas"]'))
        )
        self.assertTrue(lista.find_elements(By.CSS_SELECTOR, '[aria-label="Nota 4 de 5"]'))

        # Volta ao Finds e remove a avaliação.
        self.driver.get(URL_FINDS)
        find = self.wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, PRIMEIRO_FIND)))
        find.find_element(By.XPATH, './/button[normalize-space()="Remover avaliação"]').click()
        self.wait.until(lambda driver: all(
            estrela.get_attribute("aria-checked") == "false"
            for estrela in find.find_elements(By.CSS_SELECTOR, '[role="radio"]')
        ))
        self.esperar_envio(find)
        self.assertFalse(find.find_elements(By.XPATH, './/button[normalize-space()="Remover avaliação"]'))
        # Só vale num banco em que ninguém mais avaliou sports-1 (estado inicial).
        resumo = find.find_element(By.CSS_SELECTOR, '[data-testid="avaliacao-resumo"]').text
        self.assertEqual(resumo, "Sem avaliações")


if __name__ == "__main__":
    unittest.main(verbosity=2)
