import json
import os
import subprocess
import sys
import tempfile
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

from apoio_sessao import URL_API, _post_json, email_unico, gravar_sessao, montar_sessao  # noqa: E402

# Usuário comum publica um vídeo pelo app (Perfil → Publicar vídeo), o servidor converte com
# ffmpeg e o vídeo aparece em "Seus vídeos" e no catálogo; depois o próprio autor o remove.
# Exige frontend, Backend com ffmpeg e a comunidade de demonstração poli-usp.
URL_APP = os.environ.get("URL_APP", "http://localhost:5173")


def api(sessao, caminho):
    pedido = urllib.request.Request(URL_API + caminho, headers={"Authorization": f"Bearer {sessao['token']}"})
    with urllib.request.urlopen(pedido, timeout=10) as resposta:
        return json.loads(resposta.read() or "null")


class TestPublicarVideo(unittest.TestCase):
    def setUp(self):
        status, resposta = _post_json("/auth/cadastro", {
            "name": "Teste Envio", "email": email_unico("envio"), "password": "senha12345"})
        self.assertEqual(status, 201)
        self.sessao = montar_sessao(resposta)

        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.clipe = Path(pasta.name) / "treino-selenium.mp4"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:d=3",
                        "-f", "lavfi", "-i", "sine=d=3", "-shortest", "-c:v", "libx264", "-c:a", "aac",
                        str(self.clipe)], check=True)

        options = webdriver.ChromeOptions()
        options.add_argument("--window-size=1920,1080")
        if os.environ.get("HEADLESS") == "1":
            options.add_argument("--headless=new")
        self.driver = webdriver.Chrome(options=options)
        self.addCleanup(self.driver.quit)
        self.wait = WebDriverWait(self.driver, 10)
        self.driver.get(URL_APP)
        gravar_sessao(self.driver, self.sessao)

    def campo(self, rotulo):
        return self.wait.until(EC.presence_of_element_located(
            (By.XPATH, f"//label[starts-with(normalize-space(), '{rotulo}')]/*[self::input or self::select]")))

    def test_usuario_publica_ve_e_remove_o_proprio_video(self):
        self.driver.get(f"{URL_APP}/profile/publicar")
        self.wait.until(EC.text_to_be_present_in_element((By.TAG_NAME, "body"), "Você ainda não publicou vídeos."))

        self.driver.find_element(By.CSS_SELECTOR, '[data-testid="arquivo-video"]').send_keys(str(self.clipe))
        self.assertEqual(self.campo("Título").get_attribute("value"), "treino-selenium")
        titulo = self.campo("Título")
        titulo.clear()
        titulo.send_keys("Treino pelo Selenium")
        Select(self.campo("Categoria")).select_by_value("sports")
        self.wait.until(lambda d: len(Select(self.campo("Comunidade")).options) > 1)
        Select(self.campo("Comunidade")).select_by_value("poli-usp")
        self.driver.find_element(By.XPATH, "//button[normalize-space()='Publicar']").click()

        WebDriverWait(self.driver, 60).until(EC.text_to_be_present_in_element(
            (By.TAG_NAME, "body"), "“Treino pelo Selenium” publicado (0:03)."))
        lista = self.driver.find_element(By.CSS_SELECTOR, '[aria-label="Seus vídeos"]')
        self.assertIn("0:03 · 360p / 720p", lista.text)

        [video] = api(self.sessao, "/videos/meus")
        self.assertEqual((video["title"], video["duration"]), ("Treino pelo Selenium", 3))
        self.assertIn(video["id"], [v["id"] for v in api(self.sessao, "/videos")])

        self.driver.find_element(By.CSS_SELECTOR, '[aria-label="Remover Treino pelo Selenium"]').click()
        self.driver.find_element(By.XPATH, "//button[normalize-space()='Confirmar remoção']").click()
        self.wait.until(EC.text_to_be_present_in_element((By.TAG_NAME, "body"), "Você ainda não publicou vídeos."))
        self.assertEqual(api(self.sessao, "/videos/meus"), [])

    def test_video_de_5_min_espera_a_conversao_e_publica(self):
        # Requisito: vídeos de ~5 min. O servidor responde assim que o arquivo chega e converte numa
        # fila; a tela mostra "Convertendo…" e consulta até publicar (antes a conexão caía no Render).
        longo = self.clipe.with_name("aula-longa.mp4")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=24:d=310",
                        "-f", "lavfi", "-i", "sine=d=310", "-shortest", "-c:v", "libx264", "-preset", "veryfast",
                        "-pix_fmt", "yuv420p", "-b:v", "1200k", "-c:a", "aac", str(longo)], check=True)
        self.driver.get(f"{URL_APP}/profile/publicar")
        self.wait.until(EC.text_to_be_present_in_element((By.TAG_NAME, "body"), "Você ainda não publicou vídeos."))
        self.driver.find_element(By.CSS_SELECTOR, '[data-testid="arquivo-video"]').send_keys(str(longo))
        Select(self.campo("Categoria")).select_by_value("tips")
        self.wait.until(lambda d: len(Select(self.campo("Comunidade")).options) > 1)
        Select(self.campo("Comunidade")).select_by_value("poli-usp")
        self.driver.find_element(By.XPATH, "//button[normalize-space()='Publicar']").click()

        WebDriverWait(self.driver, 120).until(EC.text_to_be_present_in_element(
            (By.TAG_NAME, "body"), "Deixe esta página aberta."))
        WebDriverWait(self.driver, 300).until(EC.text_to_be_present_in_element(
            (By.TAG_NAME, "body"), "“aula-longa” publicado (5:10)."))
        lista = self.driver.find_element(By.CSS_SELECTOR, '[aria-label="Seus vídeos"]')
        self.assertIn("5:10 · 360p / 720p", lista.text)
        [video] = api(self.sessao, "/videos/meus")
        self.assertEqual(video["duration"], 310)
        self.addCleanup(lambda: urllib.request.urlopen(urllib.request.Request(
            URL_API + f"/videos/{video['id']}", method="DELETE",
            headers={"Authorization": f"Bearer {self.sessao['token']}"}), timeout=10))


if __name__ == "__main__":
    unittest.main()
