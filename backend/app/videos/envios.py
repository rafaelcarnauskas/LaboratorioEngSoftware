"""Fila das conversões de vídeo enviadas pelos usuários.

Converter 5 min de vídeo no plano grátis do Render (0,1 CPU) leva meia hora. Dentro do pedido HTTP isso
não dá certo: a conexão cai e, sem outros pedidos chegando, o Render desliga a instância no meio.
Então ``POST /videos/enviar`` só confere o arquivo e põe a conversão aqui; a tela consulta
``GET /videos/envios/{id}`` de tempos em tempos (o que também mantém a instância acordada).

Um trabalho por vez: dois ffmpeg juntos estouram os 512 MB. O estado fica na memória; se o servidor
reinicia, o envio some (404) e a tela pede para enviar de novo.
"""

from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Callable

logger = logging.getLogger(__name__)

GUARDAR_CONCLUIDOS_S = 3600  # envio pronto/falho fica consultável por 1 h


@dataclass
class Envio:
    id: str
    autor_id: str
    status: str = "processando"  # processando | pronto | falhou
    erro: str | None = None
    video: Any = None
    concluido_em: float | None = field(default=None, repr=False)


class FilaEnvios:
    def __init__(self) -> None:
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="conversao")
        self._envios: dict[str, Envio] = {}
        self._trava = threading.Lock()

    def agendar(self, envio_id: str, autor_id: str, trabalho: Callable[[], Any]) -> Envio:
        envio = Envio(id=envio_id, autor_id=autor_id)
        with self._trava:
            self._limpar()
            self._envios[envio_id] = envio
        self._executor.submit(self._rodar, envio, trabalho)
        return envio

    def consultar(self, envio_id: str) -> Envio | None:
        with self._trava:
            return self._envios.get(envio_id)

    def _rodar(self, envio: Envio, trabalho: Callable[[], Any]) -> None:
        try:
            video = trabalho()
        except ValueError as erro:
            self._concluir(envio, "falhou", erro=str(erro))
        except Exception:  # noqa: BLE001 - qualquer falha vira "falhou" para a tela, com o detalhe no log
            logger.exception("Conversão do envio %s falhou", envio.id)
            self._concluir(envio, "falhou", erro="Não foi possível converter o vídeo. Tente de novo.")
        else:
            self._concluir(envio, "pronto", video=video)

    def _concluir(self, envio: Envio, status: str, *, erro: str | None = None, video: Any = None) -> None:
        with self._trava:
            envio.status, envio.erro, envio.video = status, erro, video
            envio.concluido_em = time.monotonic()

    def _limpar(self) -> None:
        limite = time.monotonic() - GUARDAR_CONCLUIDOS_S
        for envio_id in [i for i, e in self._envios.items() if e.concluido_em and e.concluido_em < limite]:
            del self._envios[envio_id]
