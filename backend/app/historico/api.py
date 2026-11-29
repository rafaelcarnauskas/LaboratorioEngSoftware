# Rotas do Serviço de Histórico e do Serviço de Tempo de Uso.
# Os campos JSON seguem os nomes do front (findId, seconds, watchedAt...).
import time
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from app.autenticacao.api import PerfilPublico, obter_usuario_atual
from app.core.relogio import obter_relogio, tempo_relativo
from app.mensageria import ler_instante

from . import servico
from .modelo import RepositorioNaSessao

router = APIRouter(prefix="/api/v1", tags=["historico"])


def get_repositorio(request: Request):
    return request.app.state.plataforma.historico.repositorio


def get_dados(request: Request):
    return request.app.state.plataforma.clientes["historico"]


def get_agora():
    return int(time.time() * 1000)


def usuario_atual(usuario: PerfilPublico = Depends(obter_usuario_atual)) -> str:
    return usuario.id


class VisualizacaoEntrada(BaseModel):
    findId: str = Field(min_length=1)
    seconds: int = Field(gt=0, le=servico.MAX_SEGUNDOS)
    watchedAt: int | None = Field(default=None, gt=0)


class VisualizacaoSaida(BaseModel):
    findId: str
    seconds: int
    watchedAt: int


class GrupoHistorico(BaseModel):
    label: str
    items: list[VisualizacaoSaida]


class DiaUso(BaseModel):
    day: str
    dayKey: str
    minutes: int
    current: bool


class ResumoTempo(BaseModel):
    todayMinutes: int
    weekUsage: list[DiaUso]
    averageMinutes: int
    balancedDays: int
    dailyLimit: int
    rawPercentage: int
    clampedPercentage: int
    remainingMinutes: int
    isOverLimit: bool
    status: str


class Lembretes(BaseModel):
    model_config = ConfigDict(extra="forbid")
    bedtime: bool
    screenTime: bool
    weekly: bool


class Preferencias(BaseModel):
    dailyLimit: Literal[30, 45, 60, 90, 120]
    reminders: Lembretes


def _saida(v):
    return VisualizacaoSaida(findId=v.find_id, seconds=v.segundos, watchedAt=v.assistido_em)


@router.post("/historico/visualizacoes", response_model=VisualizacaoSaida, status_code=201)
def registrar(entrada: VisualizacaoEntrada, request: Request, usuario=Depends(usuario_atual),
              agora=Depends(get_agora)):
    # Visualização e VisualizacaoRegistrada na mesma transação.
    historico = request.app.state.plataforma.historico
    with historico.fabrica.begin() as sessao:
        v = servico.registrar_visualizacao(RepositorioNaSessao(sessao), usuario, entrada.findId,
                                           entrada.seconds, entrada.watchedAt or agora, historico.outbox)
    return _saida(v)


@router.get("/historico", response_model=list[GrupoHistorico])
def listar(usuario=Depends(usuario_atual), repo=Depends(get_repositorio), agora=Depends(get_agora)):
    return [GrupoHistorico(label=g["label"], items=[_saida(v) for v in g["items"]])
            for g in servico.historico(repo, usuario, agora)]


@router.get("/historico/recentes", response_model=list[VisualizacaoSaida])
def listar_recentes(limite: int = Query(default=4, ge=1, le=servico.MAX_VISUALIZACOES),
                    usuario=Depends(usuario_atual), repo=Depends(get_repositorio)):
    return [_saida(v) for v in servico.recentes(repo, usuario, limite)]


@router.delete("/historico", status_code=204)
def limpar(usuario=Depends(usuario_atual), repo=Depends(get_repositorio)):
    servico.limpar_historico(repo, usuario)


@router.get("/tempo/resumo", response_model=ResumoTempo)
def resumo(usuario=Depends(usuario_atual), repo=Depends(get_repositorio), agora=Depends(get_agora)):
    return servico.resumo_tempo(repo, usuario, agora)


@router.get("/tempo/preferencias", response_model=Preferencias)
def ler_preferencias(usuario=Depends(usuario_atual), repo=Depends(get_repositorio)):
    pref = repo.preferencia(usuario)
    return Preferencias(dailyLimit=pref.limite_diario, reminders=Lembretes(**pref.lembretes))


@router.put("/tempo/preferencias", response_model=Preferencias)
def salvar_preferencias(entrada: Preferencias, usuario=Depends(usuario_atual),
                        repo=Depends(get_repositorio)):
    pref = servico.atualizar_preferencias(repo, usuario, entrada.dailyLimit,
                                          entrada.reminders.model_dump())
    return Preferencias(dailyLimit=pref.limite_diario, reminders=Lembretes(**pref.lembretes))


class PreferenciaCategoria(BaseModel):
    categoria: str
    pontos: int


class VideoRecomendado(BaseModel):
    """Mesmo formato do Video de GET /videos. video_publico não tem legenda, mídia nem
    avaliações: caption vazio, mediaUrl e avaliação nulos."""
    id: str
    title: str
    category: str
    communityId: str | None
    nicheId: str | None
    author: str
    avatar: str | None
    image: str | None
    caption: str = ""
    likes: int
    commentCount: int
    postedAt: str
    duration: int
    mediaUrl: str | None = None
    mediaAvaliacao: float | None = None
    totalAvaliacoes: int = 0
    minhaAvaliacao: int | None = None
    meuComentario: str | None = None
    publishedAt: str
    categoryPoints: int


@router.get("/historico/preferencias/categorias", response_model=list[PreferenciaCategoria])
def preferencias_categorias(usuario=Depends(usuario_atual), repo=Depends(get_repositorio),
                            dados=Depends(get_dados)):
    return servico.preferencias_categorias(repo, dados, usuario)


@router.get("/historico/recomendados", response_model=list[VideoRecomendado])
def recomendados(limite: int = Query(default=10, ge=1, le=50), usuario=Depends(usuario_atual),
                 repo=Depends(get_repositorio), dados=Depends(get_dados), agora=Depends(obter_relogio)):
    return [VideoRecomendado(
        id=v["video_id"], title=v["titulo"], category=v["categoria"], duration=v["duracao_segundos"],
        image=v["thumbnail_url"], author=v["autor"].get("username", ""),
        avatar=v["autor"].get("foto_url") or None, communityId=v["comunidade_id"], nicheId=v["nicho_id"],
        likes=v["curtidas"], commentCount=v["comentarios"], publishedAt=v["publicado_em"],
        postedAt=tempo_relativo(ler_instante(v["publicado_em"]), agora),
        categoryPoints=v["pontos_categoria"],
    ) for v in servico.recomendados(repo, dados, usuario, limite)]
