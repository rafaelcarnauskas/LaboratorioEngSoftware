"""HTTP endpoints for the Videos context.

The application composes this router with the authentication dependency.
Example: ``app.include_router(create_router(videos, playback, obter_usuario_atual))``.
"""

from __future__ import annotations

import shutil
import tempfile
from pathlib import Path
from typing import Any, Callable, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.mensageria import instante_iso

from .envios import Envio, FilaEnvios
from .midia import QUALIDADES
from .modelo import Video
from .servico import (
    MAX_ENVIO_BYTES,
    MAX_IMPORTACAO_BYTES,
    MAX_IMPORTACAO_REGISTROS,
    InvalidWatchedSecondsError,
    PlaybackService,
    VideoJaExisteError,
    VideoNotFoundError,
    VideoService,
    escrever_arquivo,
    ler_arquivo,
)


def _to_camel(name: str) -> str:
    first, *rest = name.split("_")
    return first + "".join(part.capitalize() for part in rest)


class MidiaResponse(BaseModel):
    q: int
    url: str
    kbps: int


class VideoResponse(BaseModel):
    model_config = ConfigDict(
        alias_generator=_to_camel,
        from_attributes=True,
        populate_by_name=True,
    )

    id: str
    title: str
    category: str
    community_id: str
    niche_id: str | None
    author: str
    avatar: str | None
    image: str | None
    caption: str
    likes: int
    comment_count: int
    posted_at: str
    duration: int
    media_url: str | None
    media_avaliacao: float | None
    total_avaliacoes: int
    minha_avaliacao: int | None
    meu_comentario: str | None
    minha_curtida: bool = False
    midias: list[MidiaResponse] = []  # F5; com arquivo, tem precedência sobre media_url


class _Camel(BaseModel):
    model_config = ConfigDict(alias_generator=_to_camel, populate_by_name=True)


class EnvioResponse(_Camel):
    """Envio de vídeo: ``processando`` até a conversão acabar; ``pronto`` traz o vídeo publicado."""
    id: str
    status: Literal["processando", "pronto", "falhou"]
    erro: str | None = None
    video: VideoResponse | None = None


def _envio_response(envio: Envio) -> EnvioResponse:
    video = VideoResponse.model_validate(envio.video) if envio.video is not None else None
    return EnvioResponse(id=envio.id, status=envio.status, erro=envio.erro, video=video)


class AvaliacaoRequest(_Camel):
    nota: int = Field(ge=1, le=5)
    comentario: str | None = Field(default=None, max_length=500)


class MinhaAvaliacaoResponse(_Camel):
    video_id: str
    titulo: str
    nota: int
    comentario: str | None
    avaliado_em: str


class VideoCriacao(_Camel):
    id: str | None = Field(default=None, max_length=80)
    title: str = Field(min_length=1, max_length=120)
    caption: str | None = None
    category: str = Field(min_length=1, max_length=40)
    duration: int = Field(ge=1)
    community_id: str
    niche_id: str | None = None
    author_id: str | None = None
    image: str | None = None
    media_url: str | None = None


class VideoEdicao(_Camel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    caption: str | None = None
    category: str | None = Field(default=None, min_length=1, max_length=40)
    duration: int | None = Field(default=None, ge=1)
    community_id: str | None = None
    niche_id: str | None = None
    author_id: str | None = None
    image: str | None = None
    media_url: str | None = None


# Campo do corpo → coluna de ``video``.
_COLUNAS = {"id": "id", "title": "titulo", "caption": "legenda", "category": "categoria",
            "duration": "duracao_segundos", "community_id": "comunidade_id", "niche_id": "nicho_id",
            "author_id": "autor_id", "image": "thumbnail_url", "media_url": "midia_url"}


_OBRIGATORIOS = {"title", "category", "duration", "community_id"}


def _para_colunas(corpo: BaseModel, parcial: bool = False) -> dict:
    # No PATCH, null em campo obrigatório = manter o valor atual; nos opcionais, limpar.
    return {_COLUNAS[k]: v for k, v in corpo.model_dump(exclude_unset=parcial).items()
            if not (parcial and v is None and k in _OBRIGATORIOS)}


_MENSAGEM_413 = f"O arquivo passa de {MAX_IMPORTACAO_BYTES // (1024 * 1024)} MB."


class ErroImportacao(BaseModel):
    linha: int
    id: str | None
    mensagem: str


class RelatorioImportacao(BaseModel):
    criados: int
    atualizados: int
    restaurados: int
    erros: list[ErroImportacao]


class PlaybackRequest(BaseModel):
    seconds: int = Field(ge=3, le=90, description="Tempo assistido, em segundos.")


class CommentRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500)


class CommentResponse(BaseModel):
    id: str
    author: str
    avatar: str | None = None
    text: str
    postedAt: str


class PlaybackResponse(BaseModel):
    model_config = ConfigDict(alias_generator=_to_camel, populate_by_name=True)

    message: str
    video_id: str
    seconds: int
    recorded_at: str


def _authenticated_user_from_request(request: Request) -> Any:
    """Fallback for apps whose auth middleware stores the user on request.state."""
    user = getattr(request.state, "user", None)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autenticação necessária para registrar uma visualização.",
        )
    return user


def _user_id(user: Any) -> str:
    if isinstance(user, dict):
        value = user.get("id", user.get("user_id"))
    else:
        value = getattr(user, "id", getattr(user, "user_id", None))
    if value is None or not str(value).strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A sessão autenticada não contém um identificador de usuário.",
        )
    return str(value)


def _sem_usuario() -> None:
    return None


def _user_id_opcional(user: Any) -> str | None:
    return None if user is None else _user_id(user)


def _e_admin(user: Any) -> bool:
    if isinstance(user, dict):
        return bool(user.get("is_system_admin", user.get("isSystemAdmin")))
    return bool(getattr(user, "is_system_admin", False))


def create_router(
    videos: VideoService,
    playback: PlaybackService,
    current_user_dependency: Callable[..., Any] = _authenticated_user_from_request,
    optional_user_dependency: Callable[..., Any] = _sem_usuario,
) -> APIRouter:
    """Build the video API with services supplied by the application layer.

    ``current_user_dependency`` is provided by the authentication context when
    that module is integrated. ``PlaybackService`` records the reproduction and
    publishes ReproducaoRegistrada, which the History service consumes.
    """
    router = APIRouter(prefix="/api/v1/videos", tags=["Vídeos"])
    fila = FilaEnvios()

    def admin(user: Any = Depends(current_user_dependency)) -> Any:
        if not _e_admin(user):
            raise HTTPException(status_code=403, detail="Apenas administradores podem gerenciar vídeos.")
        return user

    def dono_ou_admin(video_id: str, user: Any = Depends(current_user_dependency)) -> Any:
        try:
            autor = videos.autor_de(video_id)
        except VideoNotFoundError as error:
            raise HTTPException(status_code=404, detail="Vídeo não encontrado.") from error
        if not _e_admin(user) and autor != _user_id(user):
            raise HTTPException(status_code=403, detail="Só o autor ou um administrador pode alterar este vídeo.")
        return user

    def _interagir(funcao, *args) -> Video:
        try:
            return funcao(*args)
        except VideoNotFoundError as error:
            raise HTTPException(status_code=404, detail="Vídeo não encontrado.") from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @router.get("", response_model=list[VideoResponse], name="listar_videos")
    def list_videos(
        category: str | None = Query(default=None),
        categoria: str | None = Query(default=None),
        community_id: str | None = Query(default=None),
        comunidade_id: str | None = Query(default=None),
        niches: list[str] = Query(default=[]),
        nichos: list[str] = Query(default=[]),
        ordenar: Literal["recentes", "avaliacao"] | None = Query(default=None),
        nota_minima: float | None = Query(default=None, alias="notaMinima", ge=1, le=5),
        user: Any = Depends(optional_user_dependency),
    ) -> list[Video]:
        selected_category = categoria or category
        selected_community = comunidade_id or community_id
        selected_niches = list(dict.fromkeys([*niches, *nichos]))
        return videos.list_videos(
            category=selected_category,
            community_id=selected_community,
            niche_ids=selected_niches,
            usuario_id=_user_id_opcional(user),
            ordenar=ordenar,
            nota_minima=nota_minima,
        )

    # Rotas fixas antes de /{video_id}.
    @router.get("/avaliacoes/minhas", response_model=list[MinhaAvaliacaoResponse],
                name="minhas_avaliacoes")
    def my_ratings(user: Any = Depends(current_user_dependency)) -> list[MinhaAvaliacaoResponse]:
        return [MinhaAvaliacaoResponse(**{**a, "avaliado_em": instante_iso(a["avaliado_em"])})
                for a in videos.minhas_avaliacoes(_user_id(user))]

    @router.get("/meus", response_model=list[VideoResponse], name="meus_videos")
    def mine(user: Any = Depends(current_user_dependency)) -> list[Video]:
        return videos.meus_videos(_user_id(user))

    @router.post("/enviar", response_model=EnvioResponse, status_code=202, name="enviar_video")
    async def upload(request: Request, user: Any = Depends(current_user_dependency)) -> EnvioResponse:
        # Qualquer usuário logado publica; a duração sai do próprio arquivo (ffmpeg). Responde assim que o
        # arquivo chega e passa na conferência; a conversão segue na fila (ver envios.py).
        declarado = request.headers.get("content-length", "")
        if not declarado.isdigit():
            raise HTTPException(status_code=411, detail="Envie o vídeo com Content-Length.")
        if int(declarado) > MAX_ENVIO_BYTES:
            raise HTTPException(status_code=413, detail=f"O vídeo passa de {MAX_ENVIO_BYTES // 1024**2} MB.")
        if videos.midia_dir is None:
            raise HTTPException(status_code=503, detail="Envio de vídeo indisponível.")
        formulario = await request.form(max_files=1, max_fields=10)
        arquivo = formulario.get("arquivo")
        if not hasattr(arquivo, "read"):
            raise HTTPException(status_code=422, detail="Escolha um arquivo de vídeo.")
        campos = {"titulo": "title", "legenda": "caption", "categoria": "category",
                  "comunidade_id": "communityId", "nicho_id": "nicheId"}
        dados = {coluna: formulario.get(nome) for coluna, nome in campos.items()}
        videos.midia_dir.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=videos.midia_dir, prefix=".bruto-", delete=False) as destino:
            await run_in_threadpool(shutil.copyfileobj, arquivo.file, destino, 1024 * 1024)
        await formulario.close()
        origem, autor_id = Path(destino.name), _user_id(user)
        try:
            preparado = await run_in_threadpool(videos.preparar_envio, origem, dados, autor_id)
        except ValueError as error:
            origem.unlink(missing_ok=True)
            raise HTTPException(status_code=422, detail=str(error)) from error
        except BaseException:
            origem.unlink(missing_ok=True)
            raise

        def converter() -> Video:
            try:
                return videos.concluir_envio(origem, preparado)
            finally:
                origem.unlink(missing_ok=True)

        return _envio_response(fila.agendar(preparado["id"], autor_id, converter))

    @router.get("/envios/{envio_id}", response_model=EnvioResponse, name="status_envio")
    def upload_status(envio_id: str, user: Any = Depends(current_user_dependency)) -> EnvioResponse:
        envio = fila.consultar(envio_id)
        if envio is None or (envio.autor_id != _user_id(user) and not _e_admin(user)):
            raise HTTPException(status_code=404, detail="Envio não encontrado. Se o servidor reiniciou, envie de novo.")
        return _envio_response(envio)

    @router.get("/exportar", name="exportar_videos")
    def export(formato: Literal["json", "csv"] = Query(default="json"), _admin: Any = Depends(admin)) -> Response:
        tipo = "application/json" if formato == "json" else "text/csv; charset=utf-8"
        return Response(escrever_arquivo(videos.exportar(), formato), media_type=tipo,
                        headers={"Content-Disposition": f'attachment; filename="videos.{formato}"'})

    @router.post("/importar", response_model=RelatorioImportacao, name="importar_videos")
    async def import_(request: Request, formato: Literal["json", "csv"] | None = Query(default=None),
                      user: Any = Depends(admin)) -> dict:
        # Teto de tamanho: Content-Length só recusa cedo; o corpo é lido em blocos
        # até o teto (o cabeçalho pode faltar ou mentir) e só então é interpretado.
        declarado = request.headers.get("content-length", "")
        if declarado.isdigit() and int(declarado) > MAX_IMPORTACAO_BYTES:
            raise HTTPException(status_code=413, detail=_MENSAGEM_413)
        lido = bytearray()
        async for bloco in request.stream():
            lido += bloco
            if len(lido) > MAX_IMPORTACAO_BYTES:
                raise HTTPException(status_code=413, detail=_MENSAGEM_413)
        corpo = bytes(lido)

        async def _reler() -> dict:
            return {"type": "http.request", "body": corpo, "more_body": False}

        # Aceita multipart (campo de arquivo qualquer) ou o arquivo cru no corpo.
        if request.headers.get("content-type", "").startswith("multipart/form-data"):
            formulario = await Request(request.scope, _reler).form()
            arquivo = next((v for v in formulario.values() if hasattr(v, "read")), None)
            if arquivo is None:
                raise HTTPException(status_code=422, detail="Envie um arquivo JSON ou CSV.")
            conteudo = await arquivo.read()
            nome = (arquivo.filename or "").lower()
            formato = formato or ("csv" if nome.endswith(".csv") else "json" if nome.endswith(".json") else None)
        else:
            conteudo = corpo
            tipo = request.headers.get("content-type", "")
            formato = formato or ("csv" if "csv" in tipo else "json" if "json" in tipo else None)
        try:
            registros = ler_arquivo(conteudo, formato)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        if len(registros) > MAX_IMPORTACAO_REGISTROS:
            raise HTTPException(status_code=422, detail=(
                f"O arquivo tem {len(registros)} registros; o máximo é {MAX_IMPORTACAO_REGISTROS}."))
        return await run_in_threadpool(videos.importar, registros, _user_id(user))

    @router.post("", response_model=VideoResponse, status_code=201, name="criar_video")
    def create(payload: VideoCriacao, user: Any = Depends(admin)) -> Video:
        try:
            return videos.criar_video(_para_colunas(payload), _user_id(user))
        except VideoJaExisteError as error:
            raise HTTPException(status_code=409, detail="Já existe um vídeo com esse id.") from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @router.get("/{video_id}", response_model=VideoResponse, name="obter_video")
    def get_video(video_id: str, user: Any = Depends(optional_user_dependency)) -> Video:
        try:
            return videos.get_video(video_id, _user_id_opcional(user))
        except VideoNotFoundError as error:
            raise HTTPException(status_code=404, detail="Vídeo não encontrado.") from error

    @router.get("/{video_id}/midia", name="midia_video")
    def media(video_id: str, q: int = Query(default=360), download: bool = False) -> FileResponse:
        # Pública como GET /videos (o <video src> não manda Bearer); só vídeo publicado.
        if q not in QUALIDADES:
            raise HTTPException(status_code=422, detail=f"q deve ser {' ou '.join(map(str, QUALIDADES))}.")
        try:
            caminho = videos.arquivo_midia(video_id, q)
        except VideoNotFoundError as error:
            raise HTTPException(status_code=404, detail="Mídia não encontrada.") from error
        if download:
            return FileResponse(caminho, media_type="video/mp4", filename=f"{video_id}-{q}p.mp4")
        return FileResponse(caminho, media_type="video/mp4")

    @router.get("/{video_id}/capa", name="capa_video")
    def cover(video_id: str) -> FileResponse:
        try:
            return FileResponse(videos.arquivo_capa(video_id), media_type="image/jpeg")
        except VideoNotFoundError as error:
            raise HTTPException(status_code=404, detail="Capa não encontrada.") from error

    @router.patch("/{video_id}", response_model=VideoResponse, name="editar_video")
    def update(video_id: str, payload: VideoEdicao, user: Any = Depends(dono_ou_admin)) -> Video:
        colunas = _para_colunas(payload, parcial=True)
        if not _e_admin(user):  # o autor não passa o vídeo para outra pessoa nem troca a mídia
            for coluna in ("autor_id", "duracao_segundos", "midia_url", "thumbnail_url"):
                colunas.pop(coluna, None)
        return _interagir(videos.atualizar_video, video_id, colunas)

    @router.delete("/{video_id}", status_code=204, name="remover_video")
    def remove(video_id: str, _user: Any = Depends(dono_ou_admin)) -> Response:
        try:
            videos.remover_video(video_id)
        except VideoNotFoundError as error:
            raise HTTPException(status_code=404, detail="Vídeo não encontrado.") from error
        return Response(status_code=204)

    @router.post(
        "/{video_id}/reproductions",
        response_model=PlaybackResponse,
        status_code=status.HTTP_201_CREATED,
        name="registrar_reproducao",
    )
    def register_playback(
        video_id: str,
        payload: PlaybackRequest,
        user: Any = Depends(current_user_dependency),
    ) -> PlaybackResponse:
        try:
            receipt = playback.register_view(
                user_id=_user_id(user),
                video_id=video_id,
                seconds_watched=payload.seconds,
            )
        except VideoNotFoundError as error:
            raise HTTPException(status_code=404, detail="Vídeo não encontrado.") from error
        except InvalidWatchedSecondsError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

        return PlaybackResponse(
            message="Visualização registrada.",
            video_id=receipt.video_id,
            seconds=receipt.seconds_watched,
            recorded_at=receipt.recorded_at.isoformat(),
        )

    @router.put("/{video_id}/avaliacao", response_model=VideoResponse, name="avaliar_video")
    def rate(video_id: str, payload: AvaliacaoRequest, user: Any = Depends(current_user_dependency)) -> Video:
        return _interagir(videos.avaliar, video_id, _user_id(user), payload.nota, payload.comentario)

    @router.delete("/{video_id}/avaliacao", response_model=VideoResponse, name="remover_avaliacao")
    def unrate(video_id: str, user: Any = Depends(current_user_dependency)) -> Video:
        return _interagir(videos.remover_avaliacao, video_id, _user_id(user))

    @router.put("/{video_id}/curtida", response_model=VideoResponse, name="curtir_video")
    def like(video_id: str, user: Any = Depends(current_user_dependency)) -> Video:
        return _interagir(videos.curtir, video_id, _user_id(user), True)

    @router.delete("/{video_id}/curtida", response_model=VideoResponse, name="descurtir_video")
    def unlike(video_id: str, user: Any = Depends(current_user_dependency)) -> Video:
        return _interagir(videos.curtir, video_id, _user_id(user), False)

    @router.get("/{video_id}/comentarios", response_model=list[CommentResponse], name="comentarios_do_video")
    def comments(video_id: str) -> list[dict]:
        try:
            return videos.comentarios(video_id)
        except VideoNotFoundError as error:
            raise HTTPException(status_code=404, detail="Vídeo não encontrado.") from error

    @router.post("/{video_id}/comentarios", response_model=VideoResponse, status_code=201,
                 name="comentar_video")
    def comment(video_id: str, payload: CommentRequest,
                user: Any = Depends(current_user_dependency)) -> Video:
        return _interagir(videos.comentar, video_id, _user_id(user), payload.text)

    return router
