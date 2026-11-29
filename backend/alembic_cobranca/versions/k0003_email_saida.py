"""Caixa de saída de e-mails da Cobrança.

Revision ID: k0003
Revises: k0002
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'k0003'
down_revision: str | Sequence[str] | None = 'k0002'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('email_saida',
    sa.Column('id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('usuario_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('fatura_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('para', sa.String(length=254), nullable=False),
    sa.Column('assunto', sa.String(length=200), nullable=False),
    sa.Column('corpo', sa.Text(), nullable=False),
    sa.Column('criado_em', sa.DateTime(timezone=True), nullable=False),
    sa.Column('smtp_enviado', sa.Boolean(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_email_saida_usuario_id', 'email_saida', ['usuario_id'])


def downgrade() -> None:
    op.drop_index('ix_email_saida_usuario_id', table_name='email_saida')
    op.drop_table('email_saida')
