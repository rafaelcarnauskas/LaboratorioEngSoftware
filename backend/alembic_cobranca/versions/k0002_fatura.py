"""Fatura: consumo fechado com itens congelados.

Revision ID: k0002
Revises: k0001
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = 'k0002'
down_revision: str | Sequence[str] | None = 'k0001'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('fatura',
    sa.Column('id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('usuario_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('competencia', sa.String(length=7), nullable=False),
    sa.Column('status', sa.String(length=10), nullable=False),
    sa.Column('itens', sa.JSON().with_variant(postgresql.JSONB(), 'postgresql'), nullable=False),
    sa.Column('minutos', sa.Integer(), nullable=False),
    sa.Column('servico_centavos', sa.Integer(), nullable=False),
    sa.Column('total_centavos', sa.Integer(), nullable=False),
    sa.Column('emitida_em', sa.DateTime(timezone=True), nullable=False),
    sa.Column('vencimento', sa.String(length=10), nullable=False),
    sa.Column('paga_em', sa.DateTime(timezone=True), nullable=True),
    sa.Column('forma', sa.String(length=10), nullable=True),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_fatura_usuario_id', 'fatura', ['usuario_id'])


def downgrade() -> None:
    op.drop_index('ix_fatura_usuario_id', table_name='fatura')
    op.drop_table('fatura')
