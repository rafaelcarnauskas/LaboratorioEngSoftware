import re
import unicodedata

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.autenticacao.api import PerfilPublico, obter_usuario_atual
from app.comunidades.modelo import Comunidade
from app.comunidades.servico import ComunidadeNaoEncontradaError, ServicoComunidades
from app.mensageria import instante_iso


class NichoResposta(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    nome: str


class ComunidadeResumoResposta(BaseModel):
    id: str
    nome: str
    descricao: str
    quantidade_membros: int


class ComunidadeResposta(ComunidadeResumoResposta):
    nichos: list[NichoResposta]


class ParticipacaoRequisicao(BaseModel):
    usuario_id: str


class ParticipacaoResposta(BaseModel):
    usuario_id: str
    comunidade_id: str
    participou_agora: bool
    mensagem: str
    quantidade_membros: int


class MinhaParticipacaoResposta(BaseModel):
    comunidade_id: str
    entrou_em: str


class ComunidadeRequisicao(BaseModel):
    """Corpo de criação e edição. Os nichos vêm só pelo nome; o id sai do nome."""

    nome: str = Field(min_length=2, max_length=80)
    descricao: str = Field(default="", max_length=500)
    nichos: list[str] = Field(default_factory=list, max_length=20)


router = APIRouter(prefix="/comunidades", tags=["comunidades"])


def gerar_id(texto: str) -> str:
    """``"Vida de Pet"`` -> ``"vida-de-pet"`` (sem acento, minúsculas, hífens)."""
    sem_acento = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", "-", sem_acento.lower()).strip("-")[:80]


def _exigir_admin(usuario: PerfilPublico) -> None:
    if not usuario.is_system_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Só o administrador do sistema pode criar ou editar comunidades.")


def _validar(requisicao: ComunidadeRequisicao) -> tuple[str, str, list[tuple[str, str]]]:
    nome = requisicao.nome.strip()
    if len(nome) < 2 or not gerar_id(nome):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail="Informe um nome com pelo menos 2 letras ou números.")
    nichos: dict[str, str] = {}
    for bruto in requisicao.nichos:
        nome_nicho = bruto.strip()
        nicho_id = gerar_id(nome_nicho)
        if nicho_id and nicho_id not in nichos:
            nichos[nicho_id] = nome_nicho[:80]
    return nome, requisicao.descricao.strip(), list(nichos.items())


def _nome_em_uso(servico: ServicoComunidades, nome: str, exceto: str | None = None) -> bool:
    return any(c.nome.casefold() == nome.casefold() and c.id != exceto for c in servico.listar_comunidades())


def obter_servico(request: Request) -> ServicoComunidades:
    return request.app.state.plataforma.comunidades


def _nao_encontrada(error: Exception) -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comunidade não encontrada.")


@router.get("", response_model=list[ComunidadeResposta])
def listar_comunidades(servico: ServicoComunidades = Depends(obter_servico)) -> list[Comunidade]:
    return servico.listar_comunidades()


@router.post("", response_model=ComunidadeResposta, status_code=status.HTTP_201_CREATED)
def criar_comunidade(
    requisicao: ComunidadeRequisicao,
    usuario: PerfilPublico = Depends(obter_usuario_atual),
    servico: ServicoComunidades = Depends(obter_servico),
) -> Comunidade:
    """Cria uma comunidade (só o administrador do sistema); publica ComunidadeCriada."""
    _exigir_admin(usuario)
    nome, descricao, nichos = _validar(requisicao)
    comunidade_id = gerar_id(nome)
    try:
        servico.buscar_comunidade(comunidade_id)
        existe = True
    except ComunidadeNaoEncontradaError:
        existe = False
    if existe or _nome_em_uso(servico, nome):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Já existe uma comunidade com esse nome.")
    # Nichos com o mesmo id em outra comunidade colidem na chave: prefixa com a comunidade.
    nichos = [(f"{comunidade_id}-{nicho_id}", nome_nicho) for nicho_id, nome_nicho in nichos]
    return servico.salvar_comunidade(comunidade_id, nome, descricao, nichos, criada_por=usuario.id)


@router.put("/{comunidade_id}", response_model=ComunidadeResposta)
def editar_comunidade(
    comunidade_id: str,
    requisicao: ComunidadeRequisicao,
    usuario: PerfilPublico = Depends(obter_usuario_atual),
    servico: ServicoComunidades = Depends(obter_servico),
) -> Comunidade:
    """Troca nome, descrição e nichos (só o administrador); publica ComunidadeAtualizada.

    Nichos que já existiam mantêm o id (os vídeos continuam ligados a eles)."""
    _exigir_admin(usuario)
    try:
        atual = servico.buscar_comunidade(comunidade_id)
    except ComunidadeNaoEncontradaError as error:
        raise _nao_encontrada(error) from error
    nome, descricao, nichos = _validar(requisicao)
    if _nome_em_uso(servico, nome, exceto=comunidade_id):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Já existe uma comunidade com esse nome.")
    por_nome = {n.nome.casefold(): n.id for n in atual.nichos}
    ids_atuais = {n.id for n in atual.nichos}
    finais = []
    for nicho_id, nome_nicho in nichos:
        existente = por_nome.get(nome_nicho.casefold())
        if existente is None:
            existente = nicho_id if nicho_id in ids_atuais else f"{comunidade_id}-{nicho_id}"
        finais.append((existente, nome_nicho))
    return servico.salvar_comunidade(comunidade_id, nome, descricao, finais)


# Declarada antes de /{comunidade_id} para "minhas" não ser lido como id.
@router.get("/minhas", response_model=list[MinhaParticipacaoResposta])
def minhas_comunidades(
    usuario: PerfilPublico = Depends(obter_usuario_atual),
    servico: ServicoComunidades = Depends(obter_servico),
) -> list[MinhaParticipacaoResposta]:
    """Comunidades de que o usuário logado participa (fonte para o frontend convergir)."""
    return [
        MinhaParticipacaoResposta(comunidade_id=p.comunidade_id, entrou_em=instante_iso(p.entrou_em))
        for p in servico.participacoes_do_usuario(usuario.id)
    ]


@router.get("/{comunidade_id}", response_model=ComunidadeResposta)
def detalhar_comunidade(comunidade_id: str,
                        servico: ServicoComunidades = Depends(obter_servico)) -> Comunidade:
    try:
        return servico.buscar_comunidade(comunidade_id)
    except ComunidadeNaoEncontradaError as error:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Comunidade não encontrada.",
        ) from error


@router.post(
    "/{comunidade_id}/participar",
    response_model=ParticipacaoResposta,
)
def participar(
    comunidade_id: str,
    # Mantém aceitação do corpo enviado por versões anteriores do frontend;
    # a identidade usada sempre vem do token, nunca do id recebido no corpo.
    requisicao: ParticipacaoRequisicao | None = None,
    usuario: PerfilPublico = Depends(obter_usuario_atual),
    servico: ServicoComunidades = Depends(obter_servico),
) -> ParticipacaoResposta:
    try:
        participou_agora = servico.participar(comunidade_id, usuario.id)
    except ComunidadeNaoEncontradaError as error:
        raise _nao_encontrada(error) from error

    mensagem = (
        "Usuário entrou na comunidade."
        if participou_agora
        else "Usuário já participa da comunidade."
    )
    return ParticipacaoResposta(
        usuario_id=usuario.id,
        comunidade_id=comunidade_id,
        participou_agora=participou_agora,
        mensagem=mensagem,
        quantidade_membros=servico.quantidade_membros(comunidade_id),
    )


@router.delete("/{comunidade_id}/participar", response_model=ParticipacaoResposta)
def sair(
    comunidade_id: str,
    usuario: PerfilPublico = Depends(obter_usuario_atual),
    servico: ServicoComunidades = Depends(obter_servico),
) -> ParticipacaoResposta:
    try:
        saiu = servico.sair(comunidade_id, usuario.id)
    except ComunidadeNaoEncontradaError as error:
        raise _nao_encontrada(error) from error
    return ParticipacaoResposta(
        usuario_id=usuario.id,
        comunidade_id=comunidade_id,
        participou_agora=False,
        mensagem="Usuário saiu da comunidade." if saiu else "Usuário não participava da comunidade.",
        quantidade_membros=servico.quantidade_membros(comunidade_id),
    )
