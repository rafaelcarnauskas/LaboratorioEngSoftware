"""Ambiente do Alembic do banco próprio choosen_cobranca.

Rode a partir de backend/: ``alembic -n cobranca upgrade head``. A URL vem de CHOOSEN_COBRANCA_DATABASE_URL.
"""

from app.cobranca.modelo import BaseCobranca
from app.core.config import carregar_configuracao
from app.db.alembic_env import rodar

rodar(BaseCobranca.metadata, carregar_configuracao().cobranca_database_url, "alembic_version_cobranca")
