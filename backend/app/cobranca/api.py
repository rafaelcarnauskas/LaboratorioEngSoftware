"""Rotas da Cobrança (prefixo /api/v1/cobranca). Toda rota exige sessão; fatura alheia = 404."""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from app.autenticacao.api import PerfilPublico, obter_usuario_atual
from app.core.relogio import obter_relogio

from .servico import FaturaConcorrente, FaturaJaPaga, FaturaNaoEncontrada, NadaAFaturar, ServicoCobranca

router = APIRouter(prefix="/api/v1/cobranca", tags=["Cobrança"])


def get_servico(request: Request) -> ServicoCobranca:
    return request.app.state.plataforma.cobranca


def _uid(usuario: PerfilPublico = Depends(obter_usuario_atual)) -> str:
    return usuario.id


def _detalhe(servico: ServicoCobranca, usuario_id: str, fatura_id: str) -> dict:
    try:
        return servico.detalhe(usuario_id, fatura_id)
    except FaturaNaoEncontrada as erro:
        raise HTTPException(status_code=404, detail="Fatura não encontrada.") from erro


@router.get("/tarifas")
def tarifas(_uid: str = Depends(_uid), servico: ServicoCobranca = Depends(get_servico)) -> dict:
    t = servico.tarifas
    return {"parcialCentavos": t.parcial, "completoCentavos": t.completo, "minutoCentavos": t.minuto}


@router.get("/consumo")
def consumo(uid: str = Depends(_uid), servico: ServicoCobranca = Depends(get_servico)) -> dict:
    return servico.previa(uid)


@router.post("/faturas", status_code=201)
def fechar(uid: str = Depends(_uid), servico: ServicoCobranca = Depends(get_servico),
           agora: datetime = Depends(obter_relogio)) -> dict:
    try:
        return servico.fechar(uid, agora)
    except NadaAFaturar as erro:
        raise HTTPException(status_code=422, detail=str(erro)) from erro
    except FaturaConcorrente as erro:
        raise HTTPException(status_code=409, detail=str(erro)) from erro


@router.get("/faturas")
def listar(uid: str = Depends(_uid), servico: ServicoCobranca = Depends(get_servico)) -> list[dict]:
    return servico.listar(uid)


@router.get("/faturas/{fatura_id}")
def detalhe(fatura_id: str, uid: str = Depends(_uid), servico: ServicoCobranca = Depends(get_servico)) -> dict:
    return _detalhe(servico, uid, fatura_id)


@router.get("/faturas/{fatura_id}/pix.svg")
def pix_svg(fatura_id: str, uid: str = Depends(_uid), servico: ServicoCobranca = Depends(get_servico)) -> Response:
    try:
        svg = servico.pix_svg(uid, fatura_id)
    except FaturaNaoEncontrada as erro:
        raise HTTPException(status_code=404, detail="Fatura não encontrada.") from erro
    return Response(svg, media_type="image/svg+xml")


class PagamentoEntrada(BaseModel):
    forma: Literal["boleto", "pix"]


@router.post("/faturas/{fatura_id}/pagamento")
def pagar(fatura_id: str, entrada: PagamentoEntrada, usuario: PerfilPublico = Depends(obter_usuario_atual),
          servico: ServicoCobranca = Depends(get_servico), agora: datetime = Depends(obter_relogio)) -> dict:
    try:
        return servico.pagar(usuario.id, fatura_id, entrada.forma, usuario.email, agora)
    except FaturaNaoEncontrada as erro:
        raise HTTPException(status_code=404, detail="Fatura não encontrada.") from erro
    except FaturaJaPaga as erro:
        raise HTTPException(status_code=409, detail=str(erro)) from erro


@router.post("/faturas/{fatura_id}/email")
def enviar_email(fatura_id: str, usuario: PerfilPublico = Depends(obter_usuario_atual),
                 servico: ServicoCobranca = Depends(get_servico), agora: datetime = Depends(obter_relogio)) -> dict:
    try:
        return servico.enviar_por_email(usuario.id, fatura_id, usuario.email, agora)
    except FaturaNaoEncontrada as erro:
        raise HTTPException(status_code=404, detail="Fatura não encontrada.") from erro


@router.get("/caixa-de-saida")
def caixa_de_saida(usuario: PerfilPublico = Depends(obter_usuario_atual),
                   servico: ServicoCobranca = Depends(get_servico)) -> list[dict]:
    if not usuario.is_system_admin:
        raise HTTPException(status_code=403, detail="Apenas administradores veem a caixa de saída.")
    return servico.caixa_de_saida()
