import json
import os
import sys
import unittest
import urllib.request
import uuid
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

# Garante que `apoio_sessao` (nesta mesma pasta) seja importável também quando o
# arquivo é carregado por run_all.py ou por outro runner a partir de outra pasta.
_PASTA_SELENIUM = str(Path(__file__).resolve().parent)
if _PASTA_SELENIUM not in sys.path:
    sys.path.insert(0, _PASTA_SELENIUM)

from apoio_sessao import URL_API, entrar_via_api  # noqa: E402


URL = os.environ.get("URL_APP", "http://localhost:5173")
EVIDENCE_DIR = Path(__file__).resolve().parent / "test-results" / "victor"
TITULO_3D = "Como uma impressora 3D constrói camada por camada"


class TestChoosen(unittest.TestCase):
    def setUp(self):
        options = webdriver.ChromeOptions()
        options.add_argument("--window-size=1920,1080")
        if os.environ.get("HEADLESS") == "1":
            options.add_argument("--headless=new")
        self.driver = webdriver.Chrome(options=options)
        self.addCleanup(self.driver.quit)
        self.wait = WebDriverWait(self.driver, 10)

        # Estes testes começam já logados: faz o login real do usuário de
        # demonstração no Backend (POST /auth/login), grava {token, expiresAt, user}
        # em choosen.session e recarrega, para pular a tela de login (testada em
        # test_login.py). Exige o Backend rodando e o usuário semeado.
        entrar_via_api(self.driver, URL)

        # A navegacao so aparece depois da tela inicial de loading.
        self.wait.until(
            EC.presence_of_element_located((By.CSS_SELECTOR, ".sidebar-nav"))
        )
        EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)

    def clicar(self, xpath):
        elemento = self.wait.until(
            EC.element_to_be_clickable((By.XPATH, xpath))
        )
        elemento.click()
        return elemento

    def navegar(self, aba):
        self.clicar(
            f"//nav//button[.//span[normalize-space()='{aba}']]"
        )

    def screenshot(self, nome):
        self.driver.save_screenshot(str(EVIDENCE_DIR / nome))

    # -------------------------
    # Busca por categoria (a Home de categorias virou a Home de comunidades)
    # -------------------------
    def test_busca_filtra_categoria(self):
        self.wait.until(EC.visibility_of_element_located(
            (By.XPATH, "//h1[contains(normalize-space(.), 'Olá, Victor')]")
        ))
        self.navegar("Buscar")
        self.clicar("//div[@aria-label='Filtrar por categoria']//button[normalize-space()='Tecnologia']")
        self.wait.until(lambda driver: driver.find_elements(By.CSS_SELECTOR, ".search-video-card"))
        self.wait.until(lambda driver: {
            e.text.strip().casefold() for e in driver.find_elements(By.CSS_SELECTOR, ".search-video-category")
        } == {"tecnologia"})  # o CSS mostra em maiúsculas
        self.screenshot("01_busca_filtro_tecnologia.png")

    # -------------------------
    # Profile
    # -------------------------
    def test_profile_exibe_dados_principais(self):
        self.navegar("Perfil")

        titulo = self.wait.until(
            EC.visibility_of_element_located(
                (By.XPATH, "//h1[normalize-space()='Configurações do perfil']")
            )
        )
        self.assertTrue(titulo.is_displayed())

        usuario = self.wait.until(
            EC.visibility_of_element_located((By.CSS_SELECTOR, ".profile-user strong"))
        )
        self.assertEqual(usuario.text.strip(), "Victor Mendes")
        self.screenshot("02_profile.png")

    def abrir_my_time(self):
        self.navegar("Perfil")
        self.clicar(
            "//button[contains(@class, 'profile-action')][.//span[normalize-space()='Meu tempo']]"
        )
        self.wait.until(
            EC.visibility_of_element_located(
                (By.XPATH, "//h1[normalize-space()='Meu tempo']")
            )
        )

    # -------------------------
    # My Time (preferências ficam no Backend: os testes não dependem do estado anterior)
    # -------------------------
    def test_my_time_altera_limite_diario(self):
        self.abrir_my_time()

        botao_30 = self.clicar(
            "//div[contains(@class, 'usage-limit-options')]//button[normalize-space()='30 min']"
        )

        self.wait.until(
            lambda driver: botao_30.get_attribute("aria-pressed") == "true"
        )
        self.wait.until(
            EC.text_to_be_present_in_element(
                (By.CSS_SELECTOR, ".screen-time-number-row span"),
                "30 min de limite",
            )
        )
        self.assertIn(self.driver.find_element(By.CSS_SELECTOR, ".time-status").text,
                      ("Limite atingido", "Dentro do limite"))
        self.screenshot("03_my_time_limite_30.png")

    def test_my_time_alterna_resumo_semanal(self):
        self.abrir_my_time()
        xpath = "//button[@role='switch' and starts-with(@aria-label, 'Relatório semanal de resumo')]"
        toggle = self.wait.until(EC.element_to_be_clickable((By.XPATH, xpath)))
        antes = toggle.get_attribute("aria-checked")
        depois = "false" if antes == "true" else "true"
        toggle.click()
        self.wait.until(lambda driver: toggle.get_attribute("aria-checked") == depois)
        self.screenshot("04_my_time_resumo_semanal_alternado.png")
        toggle.click()  # volta ao estado anterior
        self.wait.until(lambda driver: toggle.get_attribute("aria-checked") == antes)

    def test_my_time_volta_para_profile(self):
        self.abrir_my_time()
        self.clicar("//button[contains(normalize-space(.), 'Voltar ao perfil')]")

        titulo = self.wait.until(
            EC.visibility_of_element_located(
                (By.XPATH, "//h1[normalize-space()='Configurações do perfil']")
            )
        )
        self.assertTrue(titulo.is_displayed())

    # -------------------------
    # History
    # -------------------------
    def test_history_limpa_historico(self):
        # Garante um item no histórico (a tela lê do Backend).
        sessao = self.driver.execute_script("return JSON.parse(localStorage.getItem('choosen.session'))")
        pedido = urllib.request.Request(
            URL_API + "/historico/visualizacoes", method="POST",
            data=json.dumps({"findId": "sports-1", "seconds": 5}).encode(),
            headers={"Authorization": f"Bearer {sessao['token']}", "Content-Type": "application/json"},
        )
        urllib.request.urlopen(pedido, timeout=10).close()
        # O App carrega o histórico ao abrir: recarrega para ler o item novo.
        self.driver.refresh()
        self.wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, ".sidebar-nav")))

        self.navegar("Histórico")
        self.wait.until(
            EC.visibility_of_element_located(
                (By.XPATH, "//h1[normalize-space()='Histórico']")
            )
        )

        cartoes_antes = self.wait.until(
            lambda driver: driver.find_elements(By.CSS_SELECTOR, ".history-card")
        )
        self.assertGreater(len(cartoes_antes), 0)

        self.clicar("//button[normalize-space()='Limpar histórico']")

        vazio = self.wait.until(
            EC.visibility_of_element_located((By.CSS_SELECTOR, ".history-empty"))
        )
        self.assertIn("Nenhum vídeo assistido ainda", vazio.text)

        botao_limpar = self.driver.find_element(
            By.XPATH, "//button[normalize-space()='Limpar histórico']"
        )
        self.assertTrue(botao_limpar.get_attribute("disabled") is not None)
        self.screenshot("05_history_limpo.png")

    # -------------------------
    # Lists (listas ficam no Backend: nome único por rodada)
    # -------------------------
    def abrir_dialogo_nova_lista(self):
        self.navegar("Listas")
        self.clicar("//button[contains(normalize-space(.), 'Nova lista')]")

        return self.wait.until(
            EC.visibility_of_element_located(
                (By.CSS_SELECTOR, ".lists-dialog .lists-field input")
            )
        )

    def test_criar_lista(self):
        nome = f"Teste Selenium {uuid.uuid4().hex[:6]}"
        campo = self.abrir_dialogo_nova_lista()
        campo.send_keys(nome)
        self.clicar("//dialog//button[@type='submit']")

        self.wait.until(
            EC.text_to_be_present_in_element(
                (By.CSS_SELECTOR, ".lists-status"),
                "criada.",
            )
        )

        cartao = self.wait.until(
            EC.visibility_of_element_located(
                (By.CSS_SELECTOR, f'button[aria-label="Abrir {nome}"]')
            )
        )
        self.assertTrue(cartao.is_displayed())
        self.screenshot("06_lista_criada.png")

    def test_rejeitar_nome_so_com_espacos(self):
        campo = self.abrir_dialogo_nova_lista()
        campo.send_keys("   ")
        self.clicar("//dialog//button[@type='submit']")

        erro = self.wait.until(
            EC.visibility_of_element_located((By.ID, "list-name-error"))
        )
        self.assertEqual(
            erro.text,
            "Dê um nome à sua lista para continuar.",
        )
        self.assertEqual(campo.get_attribute("aria-invalid"), "true")
        self.screenshot("07_lista_nome_invalido.png")

    # Regressões da integração Home (comunidades) → Finds → Listas → Buscar.
    def test_home_finds_lists_search_integrados(self):
        for comunidade in ("Poli USP", "Vida de Pet"):
            with self.subTest(comunidade=comunidade):
                self.clicar(f"//button[@aria-label='Abrir {comunidade}']")
                self.wait.until(EC.visibility_of_element_located(
                    (By.CSS_SELECTOR, "[data-find-id]")
                ))
                self.navegar("Início")
                self.wait.until(EC.visibility_of_element_located(
                    (By.CSS_SELECTOR, ".community-tile-grid")
                ))

        self.navegar("Listas")
        self.wait.until(EC.visibility_of_element_located(
            (By.CSS_SELECTOR, ".lists-view h1")
        ))
        self.navegar("Buscar")
        self.wait.until(EC.element_to_be_clickable(
            (By.ID, "discover-videos")
        )).send_keys("3D")
        self.wait.until(lambda driver: len(driver.find_elements(
            By.CSS_SELECTOR, ".search-video-card"
        )) == 1)
        self.assertEqual(
            self.driver.find_element(By.CSS_SELECTOR, ".search-video-card h3").text,
            TITULO_3D,
        )

    def test_search_salva_video_em_nova_lista(self):
        nome = f"Integração Busca e Listas {uuid.uuid4().hex[:6]}"
        self.navegar("Buscar")
        self.wait.until(EC.element_to_be_clickable(
            (By.ID, "discover-videos")
        )).send_keys("3D")
        # "Salvar …" ou, se já salvo em outra rodada, "Gerenciar listas de …".
        self.clicar(f"//button[contains(@class, 'search-save-button') and contains(@aria-label, '{TITULO_3D}')]")
        self.clicar("//dialog//button[contains(., 'Criar uma nova lista')]")
        self.wait.until(EC.element_to_be_clickable(
            (By.CSS_SELECTOR, ".search-new-list-field input")
        )).send_keys(nome)
        self.clicar("//dialog//button[@type='submit']")
        self.wait.until(EC.text_to_be_present_in_element(
            (By.CSS_SELECTOR, ".search-feedback"), "salvo em"
        ))
        self.navegar("Listas")
        self.clicar(f"//button[@aria-label='Abrir {nome}']")
        video = self.wait.until(EC.visibility_of_element_located(
            (By.CSS_SELECTOR, ".lists-video-copy h2")
        ))
        self.assertEqual(video.text, TITULO_3D)


if __name__ == "__main__":
    unittest.main(verbosity=2)
