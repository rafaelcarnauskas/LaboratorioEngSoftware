"""Arquivos dos vídeos enviados no banco (arquivo_midia); a pasta de mídia vira cache.

Revision ID: v0003
Revises: v0002
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'v0003'
down_revision: str | Sequence[str] | None = 'v0002'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('arquivo_midia',
    sa.Column('video_id', sa.String(length=80), nullable=False),
    sa.Column('nome', sa.String(length=20), nullable=False),
    sa.Column('tamanho', sa.Integer(), nullable=False),
    sa.Column('conteudo', sa.LargeBinary(), nullable=False),
    sa.PrimaryKeyConstraint('video_id', 'nome')
    )


def downgrade() -> None:
    op.drop_table('arquivo_midia')
