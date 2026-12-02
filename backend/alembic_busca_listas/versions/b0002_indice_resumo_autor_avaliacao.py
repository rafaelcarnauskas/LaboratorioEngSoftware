"""F6: indice_busca guarda resumo, autor_id e avaliação (filtros e ordem=rating).

Revision ID: b0002
Revises: b0001
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'b0002'
down_revision: str | Sequence[str] | None = 'b0001'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('indice_busca') as batch:
        batch.add_column(sa.Column('resumo', sa.Text(), nullable=False, server_default=''))
        batch.add_column(sa.Column('autor_id', sa.String(length=36), nullable=True))
        batch.add_column(sa.Column('media_avaliacao', sa.Float(), nullable=True))
        batch.add_column(sa.Column('total_avaliacoes', sa.Integer(), nullable=False, server_default='0'))
        batch.create_index('ix_indice_busca_autor_id', ['autor_id'])


def downgrade() -> None:
    with op.batch_alter_table('indice_busca') as batch:
        batch.drop_index('ix_indice_busca_autor_id')
        batch.drop_column('total_avaliacoes')
        batch.drop_column('media_avaliacao')
        batch.drop_column('autor_id')
        batch.drop_column('resumo')
