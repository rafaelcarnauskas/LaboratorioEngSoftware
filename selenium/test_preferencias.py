import json
import os
import sys
import time
import unittest
import urllib.request
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait

_PASTA_SELENIUM = str(Path(__file__).resolve().parent)
if _PASTA_SELENIUM not in sys.path:
    sys.path.insert(0, _PASTA_SELENIUM)

from apoio_sessao import URL_API, _post_json, criar_video_teste, email_unico, gravar_sessao, montar_sessao  # noqa: E402


# Teste de preferência (slide: "mínimo responder a cinco sequências de uso"). Exige frontend,
# Backend e o administrador de demonstração, que cria os vídeos do teste (removidos no fim). Cada rodada usa um usuário novo, então
# o histórico começa vazio e o teste pode repetir. A 1ª sequência é feita pela tela (foco no
# Finds); as outras gravam a visualização pela mesma rota que o Finds usa
# (POST /historico/visualizacoes), porque esperar 270 s reais por vídeo não cabe num teste.
URL_APP = os.environ.get("URL_APP", "http://localhost:5173")
PARA_VOCE = '[aria-labelledby="home-for-you-title"] .home-recent-card strong'
RECENTES = '[aria-labelledby="home-recent-title"] .home-recent-card strong'
PONTOS = ".preferences-list li strong"

# (vídeo, segundos, categorias esperadas depois, em ordem). Pesos: <10% = 1, 10–89% = 2, >=90% = 3.
SEQUENCIAS = (
    ("fofo_curto", None, [("cute", 2)]),  # pela tela: ~6 s de 19 s
    ("esporte", 300, [("sports", 3), ("cute", 2)]),
    ("dica_1", 30, [("sports", 3), ("cute", 2), ("tips", 2)]),
    ("dica_2", 300, [("tips", 5), ("sports", 3), ("cute", 2)]),
    ("fofo", 300, [("cute", 5), ("tips", 5), ("sports", 3)]),
)
# (nome, categoria, duração), na ordem de criação: o último é o mais recente, e por isso o 1º
# card de "Fofura" no Finds.
VIDEOS_TESTE = (("esporte", "sports", 300), ("dica_1", "tips", 300), ("dica_2", "tips", 300),
                ("fofo", "cute", 300), ("fofo_curto", "cute", 19))


class TestPreferencias(unittest.TestCase):
    def setUp(self):
        status, resposta = _post_json("/auth/cadastro", {
            "name": "Teste Preferências", "email": email_unico("pref"), "password": "senha12345"})
        self.assertEqual(status, 201)
        self.sessao = montar_sessao(resposta)

        options = webdriver.ChromeOptions()
        options.add_argument("--window-size=1920,1080")
        if os.environ.get("HEADLESS") == "1":
            options.add_argument("--headless=new")
        self.driver = webdriver.Chrome(options=options)
        self.addCleanup(self.driver.quit)
        self.wait = WebDriverWait(self.driver, 10)
        self.driver.get(URL_APP)
        gravar_sessao(self.driver, self.sessao)

        self.ids = {nome: criar_video_teste(self, categoria, duracao)["id"]
                    for nome, categoria, duracao in VIDEOS_TESTE}
        self.videos = self.api("GET", "/videos")  # mais recente primeiro, como os recomendados
        titulos = [v["title"] for v in self.videos]
        self.assertEqual(len(titulos), len(set(titulos)), "o teste identifica cards pelo título")
        self.por_id = {v["id"]: v for v in self.videos}

    def api(self, metodo, caminho, corpo=None):
        pedido = urllib.request.Request(
            URL_API + caminho, method=metodo,
            data=None if corpo is None else json.dumps(corpo).encode(),
            headers={"Authorization": f"Bearer {self.sessao['token']}", "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(pedido, timeout=10) as resposta:
            return json.loads(resposta.read() or "null")

    def textos(self, seletor):
        return [e.text for e in self.driver.find_elements(By.CSS_SELECTOR, seletor)]

    def assistir_pela_tela(self, video_id):
        categoria = self.por_id[video_id]["category"]
        self.driver.get(f"{URL_APP}/?tela=finds&categoria={categoria}")
        self.wait.until(lambda d: d.find_elements(By.CSS_SELECTOR, f'[data-find-id="{video_id}"]'))
        primeiro = self.driver.find_elements(By.CSS_SELECTOR, "[data-find-id]")[0].get_attribute("data-find-id")
        self.assertEqual(primeiro, video_id)
        time.sleep(6)  # permanência real no vídeo (mínimo de 3 s)
        # Sair do Finds fecha a visualização e dispara o POST.
        self.driver.find_element(By.CSS_SELECTOR, 'a[aria-label="Choosen - voltar para a página inicial"]').click()
        WebDriverWait(self.driver, 10).until(lambda d: self.api("GET", "/historico/recentes"))

    def test_cinco_sequencias_de_uso_mudam_preferencias_e_para_voce(self):
        vistos = []
        lideres = []
        for numero, (nome, segundos, esperado) in enumerate(SEQUENCIAS, start=1):
            video_id = self.ids[nome]
            with self.subTest(sequencia=numero, video=nome):
                if segundos is None:
                    self.assistir_pela_tela(video_id)
                else:
                    self.api("POST", "/historico/visualizacoes", {"findId": video_id, "seconds": segundos})
                vistos.append(video_id)

                categorias = [(c["categoria"], c["pontos"]) for c in self.api("GET", "/historico/preferencias/categorias")]
                self.assertEqual(categorias, esperado)
                lideres.append(categorias[0][0])

                # Meu tempo: mesma ordem e pontos na tela.
                self.driver.get(f"{URL_APP}/profile/my-time")
                pontos = [f"{p} {'ponto' if p == 1 else 'pontos'}" for _, p in esperado]
                self.wait.until(lambda d: self.textos(PONTOS) == pontos)

                # Home: 1º do "Para você" = não visto mais recente entre as categorias de mais pontos;
                # 1º de "Assistidos recentemente" = o último assistido.
                maximo = esperado[0][1]
                topo = {c for c, p in esperado if p == maximo}
                esperado_card = next(v["title"] for v in self.videos
                                     if v["category"] in topo and v["id"] not in vistos)
                self.driver.get(URL_APP)
                self.wait.until(lambda d: self.textos(PARA_VOCE)[:1] == [esperado_card])
                titulos_vistos = {self.por_id[v]["title"] for v in vistos}
                self.assertFalse(titulos_vistos & set(self.textos(PARA_VOCE)))
                self.wait.until(lambda d: self.textos(RECENTES)[:1] == [self.por_id[video_id]["title"]])

        # A liderança muda conforme o uso.
        self.assertEqual(lideres, ["cute", "sports", "sports", "tips", "cute"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
