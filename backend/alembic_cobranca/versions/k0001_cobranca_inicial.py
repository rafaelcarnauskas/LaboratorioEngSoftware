"""Cobrança inicial: consumo e mensagens.

Revision ID: k0001
Revises: 
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = 'k0001'
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('mensagem_enviada',
    sa.Column('mensagem_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('tipo', sa.String(length=60), nullable=False),
    sa.Column('chave_entidade', sa.String(length=255), nullable=False),
    sa.Column('conteudo', sa.JSON().with_variant(postgresql.JSONB(), 'postgresql'), nullable=False),
    sa.Column('criada_em', sa.DateTime(timezone=True), nullable=False),
    sa.Column('publicada_em', sa.DateTime(timezone=True), nullable=True),
    sa.PrimaryKeyConstraint('mensagem_id')
    )
    op.create_table('mensagem_recebida',
    sa.Column('mensagem_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('tipo', sa.String(length=60), nullable=False),
    sa.Column('servico_origem', sa.String(length=40), nullable=False),
    sa.Column('recebida_em', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('mensagem_id')
    )
    op.create_table('consumo',
    sa.Column('id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('usuario_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('video_id', sa.String(length=80), nullable=False),
    sa.Column('titulo', sa.String(length=120), nullable=False),
    sa.Column('duracao_segundos', sa.Integer(), nullable=False),
    sa.Column('segundos', sa.Integer(), nullable=False),
    sa.Column('registrado_em', sa.DateTime(timezone=True), nullable=False),
    sa.Column('fatura_id', sa.Uuid(as_uuid=False), nullable=True),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_consumo_usuario_id', 'consumo', ['usuario_id'])
    op.create_index('ix_consumo_fatura_id', 'consumo', ['fatura_id'])


def downgrade() -> None:
    op.drop_index('ix_consumo_fatura_id', table_name='consumo')
    op.drop_index('ix_consumo_usuario_id', table_name='consumo')
    op.drop_table('consumo')
    op.drop_table('mensagem_recebida')
    op.drop_table('mensagem_enviada')
