"""Avaliação de vídeos: tabela avaliacao (nota 1 a 5 por usuário e vídeo).

Revision ID: v0002
Revises: v0001
Create Date: 2026-11-27
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'v0002'
down_revision: str | Sequence[str] | None = 'v0001'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('avaliacao',
    sa.Column('video_id', sa.String(length=80), nullable=False),
    sa.Column('usuario_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('nota', sa.Integer(), nullable=False),
    sa.Column('comentario', sa.Text(), nullable=True),
    sa.Column('avaliado_em', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint('nota BETWEEN 1 AND 5', name='ck_avaliacao_nota'),
    sa.ForeignKeyConstraint(['video_id'], ['video.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('video_id', 'usuario_id')
    )
    with op.batch_alter_table('avaliacao', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_avaliacao_usuario_id'), ['usuario_id'], unique=False)


def downgrade() -> None:
    with op.batch_alter_table('avaliacao', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_avaliacao_usuario_id'))
    op.drop_table('avaliacao')
