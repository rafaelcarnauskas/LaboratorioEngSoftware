"""F5 (reprodução): tocar on-line, continuar de onde parou, baixar e tocar off-line, fila de visualizações.

Exige frontend e Backend com ffmpeg. Cada teste cadastra um usuário novo, que publica um clipe de
30 s pelo envio (``POST /videos/enviar``) e o remove no fim. "Continuando de mm:ss" aparece para
posição entre 5 s e a duração menos 10 s.
"""

import json
import os
import sys
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

_PASTA_SELENIUM = str(Path(__file__).resolve().parent)
if _PASTA_SELENIUM not in sys.path:
    sys.path.insert(0, _PASTA_SELENIUM)

from apoio_sessao import URL_API, _post_json, email_unico, enviar_clipe_teste, gravar_sessao, montar_sessao  # noqa: E402

URL_APP = os.environ.get("URL_APP", "http://localhost:5173")


class TestReproducao(unittest.TestCase):
    def setUp(self):
        status, resposta = _post_json("/auth/cadastro", {
            "name": "Teste Reprodução", "email": email_unico("play"), "password": "senha12345"})
        self.assertEqual(status, 201)
        self.sessao = montar_sessao(resposta)
        self.video_id = enviar_clipe_teste(self, self.sessao["token"])["id"]
        self.card = f'[data-find-id="{self.video_id}"]'

        options = webdriver.ChromeOptions()
        options.add_argument("--window-size=1920,1080")
        options.add_argument("--autoplay-policy=no-user-gesture-required")
        if os.environ.get("HEADLESS") == "1":
            options.add_argument("--headless=new")
        self.driver = webdriver.Chrome(options=options)
        self.addCleanup(self.driver.quit)
        self.wait = WebDriverWait(self.driver, 20)
        self.driver.get(URL_APP)
        gravar_sessao(self.driver, self.sessao)

    # --- apoio ---------------------------------------------------------------------

    def api(self, caminho):
        pedido = urllib.request.Request(URL_API + caminho, headers={"Authorization": f"Bearer {self.sessao['token']}"})
        try:
            with urllib.request.urlopen(pedido, timeout=10) as resposta:
                return json.loads(resposta.read() or "null")
        except urllib.error.HTTPError as erro:
            if erro.code == 404:
                return None
            raise

    def rede(self, offline):
        vazao = 0 if offline else 50_000_000
        self.driver.set_network_conditions(offline=offline, latency=0,
                                           download_throughput=vazao, upload_throughput=vazao)

    def faixa(self):
        return self.driver.find_element(By.CSS_SELECTOR, '[data-testid="faixa-conexao"]').text

    def tempo(self, video):
        return self.driver.execute_script("return arguments[0].currentTime", video)

    def tocar(self, video):
        # Mudo: o Chrome só toca com som depois de um gesto do usuário.
        self.driver.execute_script("arguments[0].muted = true; return arguments[0].play()", video)

    def abrir_video(self):
        """Link direto para o vídeo: o card pedido entra em foco e o player pré-carrega só ele."""
        self.driver.get(f"{URL_APP}/?tela=finds&comunidade=poli-usp&find={self.video_id}")
        video = self.wait.until(lambda d: d.find_element(By.CSS_SELECTOR, f"{self.card} video[preload='metadata']"))
        self.wait.until(lambda d: video.get_attribute("src"))  # Auto: src depois da medição de banda
        ativos = self.driver.find_elements(By.CSS_SELECTOR, "[data-find-id] video[preload='metadata']")
        self.assertEqual(len(ativos), 1, "só o vídeo em foco pré-carrega")
        return video

    # --- testes --------------------------------------------------------------------

    def test_toca_online_pausa_e_continua_de_onde_parou(self):
        video = self.abrir_video()
        self.assertIn(video.get_attribute("data-qualidade"), ("360", "720"))
        self.tocar(video)
        self.wait.until(lambda d: self.tempo(video) > 1.5)

        # Pula para depois de 5 s, toca mais um pouco e pausa: o pause grava a posição.
        self.driver.execute_script("arguments[0].currentTime = 6", video)
        self.wait.until(lambda d: self.tempo(video) > 6.5)
        self.driver.execute_script("arguments[0].pause()", video)
        self.wait.until(lambda d: (self.api(f"/historico/posicoes/{self.video_id}") or {}).get("segundos", 0) >= 6)
        salvo = self.api(f"/historico/posicoes/{self.video_id}")["segundos"]

        # Ao voltar, o autoplay já continua da posição salva e avisa (sem clique; sem gesto
        # na página o Chrome só deixa tocar mudo, e o player cai para o mudo sozinho).
        self.driver.refresh()
        aviso = self.wait.until(EC.visibility_of_element_located(
            (By.CSS_SELECTOR, f'{self.card} [aria-label="Continuando de onde parou"]')))
        self.assertIn(f"Continuando de 00:{salvo:02d}", aviso.text)
        video = self.driver.find_element(By.CSS_SELECTOR, f"{self.card} video")
        self.wait.until(lambda d: self.tempo(video) >= salvo)
        self.assertFalse(self.driver.execute_script("return arguments[0].paused", video))

        # "Do início" volta ao começo e o aviso some.
        aviso.find_element(By.XPATH, ".//button[normalize-space()='Do início']").click()
        self.wait.until(lambda d: self.tempo(video) < salvo)
        self.wait.until(EC.invisibility_of_element_located(
            (By.CSS_SELECTOR, f'{self.card} [aria-label="Continuando de onde parou"]')))

    def test_baixa_toca_offline_e_envia_a_fila_ao_voltar(self):
        alvo = self.driver
        self.abrir_video()
        card = alvo.find_element(By.CSS_SELECTOR, self.card)
        card.find_element(By.XPATH, ".//button[normalize-space()='Baixar (360p)']").click()
        self.wait.until(lambda d: card.find_elements(By.XPATH, ".//button[normalize-space()='Baixado ✓']"))

        alvo.get(f"{URL_APP}/profile/downloads")
        lista = self.wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, '[aria-label="Vídeos baixados"]')))
        self.assertIn("360p", lista.text)

        self.rede(True)
        self.wait.until(lambda d: self.faixa() == "Você está off-line — só os downloads tocam.")
        lista.find_element(By.XPATH, ".//button[starts-with(@aria-label, 'Assistir')]").click()
        video = self.wait.until(lambda d: d.find_element(By.CSS_SELECTOR, '[data-testid="player-baixado"]'))
        self.assertTrue(video.get_attribute("src").startswith("blob:"))
        self.tocar(video)
        self.wait.until(lambda d: self.tempo(video) > 3)
        alvo.execute_script("arguments[0].pause()", video)

        chave = f"choosen.fila-offline.v1.{self.sessao['user']['id']}"
        self.wait.until(lambda d: json.loads(d.execute_script("return localStorage.getItem(arguments[0])", chave) or "[]"))
        fila = json.loads(alvo.execute_script("return localStorage.getItem(arguments[0])", chave))
        self.assertEqual([item["findId"] for item in fila], [self.video_id])
        segundos = fila[0]["seconds"]

        self.rede(False)
        self.wait.until(lambda d: self.faixa() == "Conexão restabelecida — 1 visualização enviada.")
        self.assertIsNone(alvo.execute_script("return localStorage.getItem(arguments[0])", chave))
        recentes = self.api("/historico/recentes?limite=10")
        self.assertEqual([(v["findId"], v["seconds"]) for v in recentes if v["findId"] == self.video_id], [(self.video_id, segundos)])


if __name__ == "__main__":
    unittest.main(verbosity=2)
