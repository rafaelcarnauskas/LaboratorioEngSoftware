"""Objetivo do usuário (F6): identificador de negócio pelo benefício; nulo = não informado.

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0003'
down_revision: str | Sequence[str] | None = '0002'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('usuario') as batch:
        batch.add_column(sa.Column('objetivo', sa.String(length=20), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('usuario') as batch:
        batch.drop_column('objetivo')
