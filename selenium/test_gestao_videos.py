import os
import sys
import unittest
import uuid
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

_PASTA_SELENIUM = str(Path(__file__).resolve().parent)
if _PASTA_SELENIUM not in sys.path:
    sys.path.insert(0, _PASTA_SELENIUM)

from apoio_sessao import entrar_via_api  # noqa: E402


# Exige frontend (npm run dev) e Backend com a gestão de vídeos (F2); o usuário de
# demonstração é administrador do sistema. Cada rodada deixa um vídeo removido
# (soft delete) no banco; o id é único por rodada para o teste poder repetir.
URL_APP = os.environ.get("URL_APP", "http://localhost:5173")
COMUNIDADE = "poli-usp"


class TestGestaoVideos(unittest.TestCase):
    def setUp(self):
        options = webdriver.ChromeOptions()
        options.add_argument("--window-size=1920,1080")
        if os.environ.get("HEADLESS") == "1":
            options.add_argument("--headless=new")

        self.driver = webdriver.Chrome(options=options)
        self.addCleanup(self.driver.quit)
        self.wait = WebDriverWait(self.driver, 10)

        entrar_via_api(self.driver, URL_APP)
        self.driver.get(f"{URL_APP}/profile/videos")
        self.lista()

    def lista(self):
        return self.wait.until(
            EC.visibility_of_element_located((By.CSS_SELECTOR, '[aria-label="Vídeos cadastrados"]'))
        )

    # Troca de tela pelo próprio App (sem recarregar a página).
    def navegar(self, caminho):
        self.driver.execute_script(
            "window.history.pushState(null, '', arguments[0]);"
            "window.dispatchEvent(new PopStateEvent('popstate'));",
            caminho,
        )

    def aviso(self, texto):
        self.wait.until(
            EC.text_to_be_present_in_element((By.CSS_SELECTOR, '.videos-page [role="status"]'), texto)
        )

    def test_cria_aparece_no_finds_remove_e_some(self):
        sufixo = uuid.uuid4().hex[:8]
        video_id = f"f2-sel-{sufixo}"
        titulo = f"Selenium F2 {sufixo}"
        post = f'[data-find-id="{video_id}"]'

        self.driver.find_element(By.XPATH, "//button[normalize-space()='+ Novo vídeo']").click()
        form = self.wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, 'form[aria-label="Novo vídeo"]')))
        campos = {
            "Id (opcional)": video_id,
            "Título": titulo,
            "Categoria": "sports",
            "Comunidade (id)": COMUNIDADE,
            "Duração (segundos)": "15",
        }
        for rotulo, valor in campos.items():
            form.find_element(By.XPATH, f".//label[starts-with(normalize-space(), '{rotulo}')]//*[self::input or self::textarea]").send_keys(valor)
        form.find_element(By.XPATH, ".//button[normalize-space()='Salvar']").click()

        self.aviso("Vídeo criado.")
        self.wait.until(EC.text_to_be_present_in_element((By.CSS_SELECTOR, '[aria-label="Vídeos cadastrados"]'), titulo))

        # O catálogo do Finds é recarregado depois da mutação (onCatalogoMudou).
        self.navegar(f"/?tela=finds&comunidade={COMUNIDADE}")
        self.wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, post)))

        self.navegar("/profile/videos")
        self.lista()
        self.driver.find_element(By.CSS_SELECTOR, f'button[aria-label="Remover {titulo}"]').click()
        self.driver.find_element(By.XPATH, "//button[normalize-space()='Confirmar remoção']").click()
        self.aviso("Vídeo removido.")
        self.wait.until_not(EC.text_to_be_present_in_element((By.CSS_SELECTOR, '[aria-label="Vídeos cadastrados"]'), titulo))

        self.navegar(f"/?tela=finds&comunidade={COMUNIDADE}")
        self.wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, '[data-testid="find"]')))
        self.wait.until(lambda driver: len(driver.find_elements(By.CSS_SELECTOR, post)) == 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
