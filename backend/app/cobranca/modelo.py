"""Banco próprio ``choosen_cobranca``.

``consumo``: um registro por VisualizacaoRegistrada (id = id da mensagem), com
título e duração congelados na ingestão; ``fatura_id`` nulo = ainda não faturado.
``fatura``: consumo fechado, com os itens congelados em JSON e valores em centavos.
``email_saida``: caixa de saída local (boleto/PIX e recibos); SMTP só se configurado.
O esquema vem de ``alembic_cobranca/``.
"""

from datetime import datetime

from sqlalchemy import Boolean, Integer, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.db.base import JSONB, UUID, DataHoraTZ
from app.mensageria.outbox import MensagemEnviadaMixin, MensagemRecebidaMixin


class BaseCobranca(DeclarativeBase):
    pass


class ConsumoTabela(BaseCobranca):
    __tablename__ = "consumo"

    id: Mapped[str] = mapped_column(UUID, primary_key=True)  # mensagem_id da VisualizacaoRegistrada
    usuario_id: Mapped[str] = mapped_column(UUID, nullable=False, index=True)  # ref. lógica usuario_publico
    video_id: Mapped[str] = mapped_column(String(80), nullable=False)  # ref. lógica video_publico
    titulo: Mapped[str] = mapped_column(String(120), nullable=False)
    duracao_segundos: Mapped[int] = mapped_column(Integer, nullable=False)
    segundos: Mapped[int] = mapped_column(Integer, nullable=False)  # já limitado à duração
    registrado_em: Mapped[datetime] = mapped_column(DataHoraTZ, nullable=False)
    fatura_id: Mapped[str | None] = mapped_column(UUID, nullable=True, index=True)


class FaturaTabela(BaseCobranca):
    __tablename__ = "fatura"

    id: Mapped[str] = mapped_column(UUID, primary_key=True)
    usuario_id: Mapped[str] = mapped_column(UUID, nullable=False, index=True)
    competencia: Mapped[str] = mapped_column(String(7), nullable=False)  # AAAA-MM, fuso de São Paulo
    status: Mapped[str] = mapped_column(String(10), nullable=False)  # pendente | paga
    itens: Mapped[list] = mapped_column(JSONB, nullable=False)
    minutos: Mapped[int] = mapped_column(Integer, nullable=False)
    servico_centavos: Mapped[int] = mapped_column(Integer, nullable=False)
    total_centavos: Mapped[int] = mapped_column(Integer, nullable=False)
    emitida_em: Mapped[datetime] = mapped_column(DataHoraTZ, nullable=False)
    vencimento: Mapped[str] = mapped_column(String(10), nullable=False)  # AAAA-MM-DD
    paga_em: Mapped[datetime | None] = mapped_column(DataHoraTZ, nullable=True)
    forma: Mapped[str | None] = mapped_column(String(10), nullable=True)  # boleto | pix


class EmailSaida(BaseCobranca):
    __tablename__ = "email_saida"

    id: Mapped[str] = mapped_column(UUID, primary_key=True)
    usuario_id: Mapped[str] = mapped_column(UUID, nullable=False, index=True)
    fatura_id: Mapped[str] = mapped_column(UUID, nullable=False)
    para: Mapped[str] = mapped_column(String(254), nullable=False)
    assunto: Mapped[str] = mapped_column(String(200), nullable=False)
    corpo: Mapped[str] = mapped_column(Text, nullable=False)  # HTML
    criado_em: Mapped[datetime] = mapped_column(DataHoraTZ, nullable=False)
    smtp_enviado: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class MensagemEnviada(MensagemEnviadaMixin, BaseCobranca):
    """Cobrança ainda não publica mensagens; a tabela existe em todo banco próprio."""


class MensagemRecebida(MensagemRecebidaMixin, BaseCobranca):
    """Consome VisualizacaoRegistrada e UsuarioRemovido."""
