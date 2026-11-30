"""F6: usuario_publico.objetivo; video_publico.legenda, media_avaliacao e total_avaliacoes.

Revision ID: c0003
Revises: c0002
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c0003"
down_revision: str | Sequence[str] | None = "c0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("usuario_publico") as batch:
        batch.add_column(sa.Column("objetivo", sa.String(length=20), nullable=True))
    with op.batch_alter_table("video_publico") as batch:
        batch.add_column(sa.Column("legenda", sa.Text(), nullable=False, server_default=""))
        batch.add_column(sa.Column("media_avaliacao", sa.Float(), nullable=True))
        batch.add_column(sa.Column("total_avaliacoes", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    with op.batch_alter_table("video_publico") as batch:
        batch.drop_column("total_avaliacoes")
        batch.drop_column("media_avaliacao")
        batch.drop_column("legenda")
    with op.batch_alter_table("usuario_publico") as batch:
        batch.drop_column("objetivo")
