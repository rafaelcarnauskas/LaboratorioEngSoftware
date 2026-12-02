"""Aplicação FastAPI do Choosen.

`uvicorn app.main:app` importa este módulo, que chama `create_app()`. Como
`create_app()` lê a configuração primeiro, uma variável inválida encerra o
processo antes de a porta abrir (Requisitos 13.6 e 13.7).
"""

import logging
import os
import re

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.autenticacao.api import obter_usuario_atual, obter_usuario_opcional, router as autenticacao_router
from app.autenticacao.servico import ErroDominio
from app.busca_listas.api import router as busca_listas_router
from app.cobranca.api import router as cobranca_router
from app.comunidades.api import router as comunidades_router
from app.core.config import carregar_configuracao
from app.historico.api import router as historico_router
from app.infraestrutura.api import router as infraestrutura_router
from app.plataforma import montar_plataforma
from app.videos.api import create_router as create_videos_router

logger = logging.getLogger("app.main")

METODOS_CORS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
CABECALHOS_CORS = ["Authorization", "Content-Type", "Range"]
# O <video> lê o tamanho e pula por Range (F5).
CABECALHOS_EXPOSTOS = ["Content-Range", "Content-Length", "Accept-Ranges"]

# Primeiro item de `loc` que indica a origem do valor, não o nome do campo.
_ORIGENS_LOC = {"body", "query", "path", "header", "cookie"}
_SNAKE = re.compile(r"_([a-z0-9])")


def corpo_erro(code: str, message: str, fields: list[dict] | None = None) -> dict:
    """Monta o envelope `{"error": {"code", "message", "fields"}}`; `fields` só quando informado."""
    erro: dict = {"code": code, "message": message}
    if fields is not None:
        erro["fields"] = fields
    return {"error": erro}


def resposta_erro(status: int, code: str, message: str, fields: list[dict] | None = None,
                  headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse(status_code=status, content=corpo_erro(code, message, fields), headers=headers)


def _camel_case(nome: str) -> str:
    return _SNAKE.sub(lambda m: m.group(1).upper(), nome)


def _nome_do_campo(loc: tuple | list) -> str:
    partes = list(loc)
    if partes and partes[0] in _ORIGENS_LOC:
        origem = partes.pop(0)
    else:
        origem = None
    for parte in partes:
        if isinstance(parte, str):
            return _camel_case(parte)
    # Corpo ausente ou JSON malformado: o erro é do corpo inteiro.
    return origem or "body"


def campos_da_validacao(erros: list[dict]) -> list[dict]:
    """Converte os erros do FastAPI em `[{"field", "message"}]`, um por campo, na ordem recebida."""
    campos: list[dict] = []
    vistos: set[str] = set()
    for erro in erros:
        campo = _nome_do_campo(erro.get("loc", ()))
        if campo in vistos:
            continue
        vistos.add(campo)
        campos.append({"field": campo, "message": str(erro.get("msg", "Valor inválido."))})
    return campos


async def _tratar_validacao(_request: Request, exc: RequestValidationError) -> JSONResponse:
    return resposta_erro(422, "validacao", "Alguns campos são inválidos.",
                         campos_da_validacao(exc.errors()))


async def _tratar_erro_dominio(_request: Request, exc: ErroDominio) -> JSONResponse:
    # `headers` leva, por exemplo, `WWW-Authenticate: Bearer` no 401 sessao_invalida.
    return resposta_erro(exc.status, exc.code, exc.message, exc.fields,
                         getattr(exc, "headers", None))


async def _tratar_erro_interno(request: Request, exc: Exception) -> JSONResponse:
    # Detalhes técnicos só no log; o corpo não expõe nada da exceção.
    logger.error("Erro não tratado em %s %s", request.method, request.url.path,
                 exc_info=(type(exc), exc, exc.__traceback__))
    return resposta_erro(500, "erro_interno", "Ocorreu um erro inesperado. Tente novamente.")


def _origens_cors(config) -> list[str]:
    """Origens de `CHOOSEN_CORS_ORIGINS` mais, se existir, `CORS_ORIGINS` (usada no Render)."""
    origens = list(config.lista_cors)
    extras = os.environ.get("CORS_ORIGINS", "")
    for origem in extras.split(","):
        origem = origem.strip()
        if origem and origem not in origens:
            origens.append(origem)
    return origens


def create_app() -> FastAPI:
    config = carregar_configuracao()
    if config.env != "test":
        # O Render sobe só o uvicorn: as migrations rodam aqui (idempotentes).
        from app.db import migrar
        if migrar.main() != 0:
            raise RuntimeError("Falha ao aplicar as migrations.")

    app = FastAPI(title="Choosen API", version="0.1.0")
    app.state.config = config
    # Cada microserviço com o próprio banco; o compartilhado só pela infraestrutura.
    # Só cria engines e fábricas de sessões: o esquema vem das migrations
    # (`python -m app.db.migrar`, Requisito 13.8).
    plataforma = montar_plataforma(config)
    app.state.plataforma = plataforma
    app.state.engine = plataforma.engines["autenticacao"]
    app.state.session_local = plataforma.fabricas["autenticacao"]
    plataforma.preparar()

    app.add_middleware(
        CORSMiddleware,
        allow_origins=_origens_cors(config),
        allow_credentials=False,  # o token vai no cabeçalho Authorization, não em cookie
        allow_methods=METODOS_CORS,
        allow_headers=CABECALHOS_CORS,
        expose_headers=CABECALHOS_EXPOSTOS,
    )

    app.add_exception_handler(ErroDominio, _tratar_erro_dominio)
    app.add_exception_handler(RequestValidationError, _tratar_validacao)
    app.add_exception_handler(Exception, _tratar_erro_interno)

    app.include_router(autenticacao_router, prefix="/api/v1")
    app.include_router(
        comunidades_router,
        prefix="/api/v1",
        dependencies=[Depends(obter_usuario_atual)],
    )
    app.include_router(historico_router)  # já tem o prefixo /api/v1
    app.include_router(busca_listas_router)  # já tem o prefixo /api/v1
    app.include_router(cobranca_router)  # já tem o prefixo /api/v1
    app.include_router(
        create_videos_router(plataforma.videos, plataforma.reproducoes, obter_usuario_atual,
                             obter_usuario_opcional)
    )
    # API de Dados Compartilhados (interface remota da infraestrutura, para serviços).
    app.include_router(infraestrutura_router)

    # Sem dependências: não lê Authorization nem acessa o banco (Requisito 13.10).
    @app.get("/api/v1/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    # Rota antiga mantida para quem já usa /health (ex.: health check do Render).
    app.add_api_route("/health", health, methods=["GET"], tags=["health"], include_in_schema=False)

    return app


app = create_app()
