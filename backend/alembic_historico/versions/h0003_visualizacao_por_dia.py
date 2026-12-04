"""Visualização por vídeo e dia: ``assistido_em`` entra na chave de ``visualizacao``.

Antes era uma linha por (usuario_id, video_id), com os segundos de todos os dias
somados no dia da última vez. Agora o serviço junta só as visualizações do mesmo
dia local, e o mesmo vídeo pode ter uma linha por dia. As linhas existentes ficam
como estão (no dia do seu ``assistido_em``).

Recria a tabela (criar, copiar, apagar, renomear) em vez de trocar a chave no
lugar: funciona igual no SQLite e no PostgreSQL. O downgrade volta a juntar as
linhas por vídeo (soma dos segundos, até 24 h, e o instante mais recente).

Revision ID: h0003
Revises: h0002
Create Date: 2026-12-03
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'h0003'
down_revision: str | Sequence[str] | None = 'h0002'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUNAS = 'usuario_id, video_id, segundos_assistidos, assistido_em'
MAX_SEGUNDOS = 86400


def _criar(nome, chave, nome_chave):
    op.create_table(nome,
    sa.Column('usuario_id', sa.Uuid(as_uuid=False), nullable=False),
    sa.Column('video_id', sa.String(length=80), nullable=False),
    sa.Column('segundos_assistidos', sa.Integer(), nullable=False),
    sa.Column('assistido_em', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint(*chave, name=nome_chave)
    )


def upgrade() -> None:
    _criar('visualizacao_nova', ('usuario_id', 'video_id', 'assistido_em'), 'visualizacao_dia_pkey')
    op.execute(f'INSERT INTO visualizacao_nova ({COLUNAS}) SELECT {COLUNAS} FROM visualizacao')
    op.drop_table('visualizacao')
    op.rename_table('visualizacao_nova', 'visualizacao')


def downgrade() -> None:
    _criar('visualizacao_antiga', ('usuario_id', 'video_id'), 'visualizacao_pkey')
    op.execute(
        f'INSERT INTO visualizacao_antiga ({COLUNAS}) '
        f'SELECT usuario_id, video_id, '
        f'CASE WHEN SUM(segundos_assistidos) > {MAX_SEGUNDOS} THEN {MAX_SEGUNDOS} '
        f'ELSE SUM(segundos_assistidos) END, MAX(assistido_em) '
        f'FROM visualizacao GROUP BY usuario_id, video_id'
    )
    op.drop_table('visualizacao')
    op.rename_table('visualizacao_antiga', 'visualizacao')
