"""Regras do serviço de Cobrança: consumo, tarifa e faturas."""

import html
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID as Uuid
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.infraestrutura.catalogo import VIDEO_PUBLICO
from app.infraestrutura.cliente import ClienteDadosCompartilhados
from app.mensageria import Mensagem, instante_iso, ler_instante

from . import pagamento
from .correio import Correio
from .modelo import ConsumoTabela, EmailSaida, FaturaTabela

logger = logging.getLogger("choosen.cobranca")

FUSO = ZoneInfo("America/Sao_Paulo")
PRAZO_VENCIMENTO = timedelta(days=7)


class NadaAFaturar(ValueError):
    """Não há consumo aberto para fechar."""


class FaturaConcorrente(RuntimeError):
    """Outro fechamento levou parte do consumo antes deste."""


class FaturaNaoEncontrada(LookupError):
    """A fatura não existe ou é de outro usuário."""


class FaturaJaPaga(RuntimeError):
    """Pagamento de fatura que já está paga."""


@dataclass(frozen=True)
class Tarifas:
    parcial: int = 10
    completo: int = 30
    minuto: int = 1


def classe(segundos: int, duracao: int) -> str:
    """Mesmos limiares da F3: clicado (<10 %), parcial (10–89 %), completo (≥90 %)."""
    fracao = segundos / duracao if duracao > 0 else 0
    return "completo" if fracao >= 0.9 else "parcial" if fracao >= 0.1 else "clicado"


def _reais(centavos: int) -> str:
    return f"R$ {centavos // 100},{centavos % 100:02d}"


def corpo_email(f: dict, chamada: str, paga: bool = False) -> str:
    """HTML do e-mail: consumo (itens, minutos, total) e, se pendente, boleto e PIX com o QR inline."""
    linhas = "".join(
        f"<tr><td>{html.escape(i['titulo'])}</td><td>{i['segundos']} s</td><td>{i['classe']}</td>"
        f"<td>{_reais(i['valorCentavos'])}</td></tr>" for i in f["itens"])
    return (
        f"<h1>ChooSen — fatura {f['competencia']}</h1><p>{html.escape(chamada)}</p>"
        "<table><tr><th>Vídeo</th><th>Assistido</th><th>Classe</th><th>Valor</th></tr>"
        f"{linhas}</table>"
        f"<p>Tempo de serviço: {f['minutos']} min = {_reais(f['servicoCentavos'])}</p>"
        f"<p><strong>Total: {_reais(f['totalCentavos'])}</strong> · vencimento {f['vencimento']}</p>"
        + (f"<p>Paga em {f['pagaEm']} por {(f['forma'] or '').upper()}.</p>" if paga else
           f"<p>Boleto (linha digitável): <code>{f['boleto']['linhaDigitavel']}</code></p>"
           f"<p>PIX copia e cola: <code>{html.escape(f['pix']['payload'])}</code></p>"
           + pagamento.qr_svg(f["pix"]["payload"]))
        +         "<p><small>Pagamento simulado (trabalho acadêmico): boleto e PIX não são reais.</small></p>"
    )


class ServicoCobranca:
    def __init__(self, fabrica: sessionmaker, dados: ClienteDadosCompartilhados, tarifas: Tarifas,
                 correio: Correio | None = None) -> None:
        self._fabrica = fabrica
        self._dados = dados
        self.tarifas = tarifas
        self.correio = correio or Correio()

    # --- tarifa ------------------------------------------------------------------------

    def _preco(self, c: str) -> int:
        return {"clicado": 0, "parcial": self.tarifas.parcial, "completo": self.tarifas.completo}[c]

    def _calcular(self, consumos: list[ConsumoTabela]) -> dict:
        """Classe por vídeo, somando os segundos dele neste conjunto de consumo."""
        por_video: dict[str, dict] = {}
        for c in consumos:
            item = por_video.setdefault(c.video_id, {"videoId": c.video_id, "titulo": c.titulo,
                                                     "segundos": 0, "duracao": c.duracao_segundos})
            item["segundos"] += c.segundos
            item["duracao"] = max(item["duracao"], c.duracao_segundos)
        itens = []
        for item in por_video.values():
            item["segundos"] = min(item["segundos"], item["duracao"])
            item["classe"] = classe(item["segundos"], item["duracao"])
            item["valorCentavos"] = self._preco(item["classe"])
            itens.append(item)
        minutos = sum(c.segundos for c in consumos) // 60
        servico = minutos * self.tarifas.minuto
        return {"itens": itens, "minutos": minutos, "servicoCentavos": servico,
                "totalCentavos": sum(i["valorCentavos"] for i in itens) + servico}

    def _abertos(self, sessao: Session, usuario_id: str) -> list[ConsumoTabela]:
        return list(sessao.scalars(select(ConsumoTabela)
                                   .where(ConsumoTabela.usuario_id == usuario_id, ConsumoTabela.fatura_id.is_(None))
                                   .order_by(ConsumoTabela.registrado_em, ConsumoTabela.id)))

    def previa(self, usuario_id: str) -> dict:
        with self._fabrica() as sessao:
            return self._calcular(self._abertos(sessao, usuario_id))

    # --- faturas -----------------------------------------------------------------------

    def fechar(self, usuario_id: str, agora: datetime) -> dict:
        """Fecha todo o consumo aberto numa fatura pendente, numa transação só."""
        fatura_id = str(uuid4())
        with self._fabrica.begin() as sessao:
            consumos = self._abertos(sessao, usuario_id)
            if not consumos:
                raise NadaAFaturar("Não há consumo para faturar.")
            calculo = self._calcular(consumos)
            if calculo["totalCentavos"] == 0:
                raise NadaAFaturar("Nada a cobrar: o consumo aberto não tem valor.")  # consumo fica aberto
            local = agora.astimezone(FUSO)
            sessao.add(FaturaTabela(
                id=fatura_id, usuario_id=usuario_id, competencia=local.strftime("%Y-%m"), status="pendente",
                itens=calculo["itens"], minutos=calculo["minutos"], servico_centavos=calculo["servicoCentavos"],
                total_centavos=calculo["totalCentavos"], emitida_em=agora,
                vencimento=(local.date() + PRAZO_VENCIMENTO).isoformat(),
            ))
            ids = [c.id for c in consumos]
            r = sessao.execute(update(ConsumoTabela)
                               .where(ConsumoTabela.fatura_id.is_(None), ConsumoTabela.id.in_(ids))
                               .values(fatura_id=fatura_id))
            if r.rowcount != len(ids):
                raise FaturaConcorrente("Outro fechamento está em andamento; tente de novo.")
        return self.detalhe(usuario_id, fatura_id)

    def _fatura(self, sessao: Session, usuario_id: str, fatura_id: str) -> FaturaTabela:
        try:
            Uuid(fatura_id)
        except ValueError:
            raise FaturaNaoEncontrada(fatura_id) from None
        f = sessao.get(FaturaTabela, fatura_id)
        if f is None or f.usuario_id != usuario_id:
            raise FaturaNaoEncontrada(fatura_id)
        return f

    @staticmethod
    def _resumo(f: FaturaTabela) -> dict:
        return {"id": f.id, "competencia": f.competencia, "status": f.status, "totalCentavos": f.total_centavos,
                "emitidaEm": instante_iso(f.emitida_em), "vencimento": f.vencimento,
                "pagaEm": instante_iso(f.paga_em) if f.paga_em else None, "forma": f.forma}

    def listar(self, usuario_id: str) -> list[dict]:
        with self._fabrica() as sessao:
            return [self._resumo(f) for f in sessao.scalars(
                select(FaturaTabela).where(FaturaTabela.usuario_id == usuario_id)
                .order_by(FaturaTabela.emitida_em.desc(), FaturaTabela.id))]

    def _detalhe(self, f: FaturaTabela) -> dict:
        return {**self._resumo(f), "itens": f.itens, "minutos": f.minutos,
                "servicoCentavos": f.servico_centavos,
                "boleto": pagamento.boleto(f.id, f.total_centavos, datetime.fromisoformat(f.vencimento).date()),
                "pix": pagamento.pix(f.id, f.total_centavos)}

    def detalhe(self, usuario_id: str, fatura_id: str) -> dict:
        with self._fabrica() as sessao:
            return self._detalhe(self._fatura(sessao, usuario_id, fatura_id))

    def pix_svg(self, usuario_id: str, fatura_id: str) -> str:
        return pagamento.qr_svg(self.detalhe(usuario_id, fatura_id)["pix"]["payload"])

    # --- pagamento simulado e e-mail ---------------------------------------------------

    def pagar(self, usuario_id: str, fatura_id: str, forma: str, para: str, agora: datetime) -> dict:
        """Simula a compensação; só uma chamada vence (UPDATE condicional).

        O recibo entra na caixa de saída na mesma transação; o SMTP vem depois do commit."""
        with self._fabrica.begin() as sessao:
            linha = self._fatura(sessao, usuario_id, fatura_id)
            r = sessao.execute(update(FaturaTabela)
                               .where(FaturaTabela.id == fatura_id, FaturaTabela.status == "pendente")
                               .values(status="paga", paga_em=agora, forma=forma))
            if r.rowcount != 1:
                raise FaturaJaPaga("Esta fatura já está paga.")
            sessao.refresh(linha)
            f = self._detalhe(linha)
            email = self._gravar_email(sessao, usuario_id, f, para, f"Recibo da fatura {f['competencia']}",
                                       corpo_email(f, "Pagamento recebido. Obrigado!", paga=True), agora)
        self._despachar(email)
        return f

    def enviar_por_email(self, usuario_id: str, fatura_id: str, para: str, agora: datetime) -> dict:
        with self._fabrica.begin() as sessao:
            f = self._detalhe(self._fatura(sessao, usuario_id, fatura_id))
            pendente = f["status"] == "pendente"
            chamada = "Pague pelo boleto ou pelo QR code PIX abaixo." if pendente else "Esta fatura já está paga."
            email = self._gravar_email(sessao, usuario_id, f, para, f"Fatura {f['competencia']} — boleto e PIX",
                                       corpo_email(f, chamada, paga=not pendente), agora)
        return self._despachar(email)

    @staticmethod
    def _gravar_email(sessao: Session, usuario_id: str, f: dict, para: str, assunto: str, corpo: str,
                      agora: datetime) -> dict:
        email = {"id": str(uuid4()), "para": para, "assunto": assunto, "corpo": corpo}
        sessao.add(EmailSaida(**email, usuario_id=usuario_id, fatura_id=f["id"], criado_em=agora, smtp_enviado=False))
        return email

    def _despachar(self, email: dict) -> dict:
        """SMTP depois do commit; sem SMTP (ou com falha), o e-mail fica só na caixa de saída."""
        smtp = self.correio.enviar(email["para"], email["assunto"], email["corpo"])
        if smtp:
            with self._fabrica.begin() as sessao:
                sessao.get(EmailSaida, email["id"]).smtp_enviado = True
        return {"para": email["para"], "smtp": smtp}

    def caixa_de_saida(self) -> list[dict]:
        with self._fabrica() as sessao:
            return [{"id": e.id, "usuarioId": e.usuario_id, "faturaId": e.fatura_id, "para": e.para,
                     "assunto": e.assunto, "corpo": e.corpo, "criadoEm": instante_iso(e.criado_em),
                     "smtp": e.smtp_enviado}
                    for e in sessao.scalars(select(EmailSaida).order_by(EmailSaida.criado_em.desc(), EmailSaida.id))]

    # --- consumidor --------------------------------------------------------------------

    def ao_registrar_visualizacao(self, sessao: Session, mensagem: Mensagem) -> None:
        """Um consumo por mensagem; título e duração congelados agora, segundos até a duração."""
        if sessao.get(ConsumoTabela, mensagem.mensagem_id) is not None:
            return
        c = mensagem.conteudo
        video = self._dados.obter(VIDEO_PUBLICO, c["video_id"])
        if video is None:
            logger.warning("Visualização de vídeo inexistente (%s) ignorada.", c["video_id"])
            return
        sessao.add(ConsumoTabela(
            id=mensagem.mensagem_id, usuario_id=c["usuario_id"], video_id=c["video_id"],
            titulo=video["titulo"], duracao_segundos=video["duracao_segundos"],
            segundos=min(int(c["segundos"]), video["duracao_segundos"]),
            registrado_em=ler_instante(mensagem.criada_em),
        ))

    def ao_remover_usuario(self, sessao: Session, mensagem: Mensagem) -> None:
        usuario_id = mensagem.conteudo["usuario_id"]
        sessao.execute(delete(ConsumoTabela).where(ConsumoTabela.usuario_id == usuario_id))
        sessao.execute(delete(FaturaTabela).where(FaturaTabela.usuario_id == usuario_id))
        sessao.execute(delete(EmailSaida).where(EmailSaida.usuario_id == usuario_id))
