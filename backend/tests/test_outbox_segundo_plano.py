"""Com o outbox dos Vídeos em segundo plano, comentar não espera a entrega da mensagem."""

import threading
import time

from app.mensageria import VIDEO_ATUALIZADO, VIDEOS


def test_comentar_responde_antes_da_entrega(amb):
    amb.criar_video("v-fundo", "basquete")
    outbox = amb.app.state.plataforma.outboxes[VIDEOS]
    outbox.em_segundo_plano = True
    liberar, entregues = threading.Event(), []
    publicar_original = outbox._barramento.publicar

    def publicar(mensagem):
        assert liberar.wait(5), "a entrega deveria esperar o teste liberar"
        publicar_original(mensagem)
        entregues.append(mensagem.tipo)

    outbox._barramento = type("Lento", (), {"publicar": staticmethod(publicar)})()

    r = amb.cliente.post("/api/v1/videos/v-fundo/comentarios", json={"text": "Rápido!"}, headers=amb.admin.headers)
    assert r.status_code == 201, r.text
    assert r.json()["commentCount"] == 1
    assert entregues == []  # a resposta saiu antes da entrega

    liberar.set()
    limite = time.monotonic() + 5
    while not entregues and time.monotonic() < limite:
        time.sleep(0.02)
    assert entregues == [VIDEO_ATUALIZADO]
    assert outbox._proximo_lote() == []
