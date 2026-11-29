"""Posição de reprodução por usuário e vídeo (F5, "continuar de mm:ss").

Revision ID: h0002
Revises: h0001
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'h0002'
down_revision: str | Sequence[str] | None = 'h0001'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('posicao',
    sa.Column('usuario_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('video_id', sa.String(length=80), nullable=False),
    sa.Column('segundos', sa.Integer(), nullable=False),
    sa.Column('atualizado_em', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('usuario_id', 'video_id')
    )


def downgrade() -> None:
    op.drop_table('posicao')
