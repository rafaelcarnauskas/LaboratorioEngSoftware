"""Migrations do banco choosen_videos (v0002 = avaliacao) e importação do app."""

import os

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from app.db.migrar import ALEMBIC_INI


def _tabelas(url):
    engine = create_engine(url)
    try:
        return set(inspect(engine).get_table_names())
    finally:
        engine.dispose()


def test_migrations_de_videos_sobem_e_descem(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'videos.db').as_posix()}"
    monkeypatch.setenv("CHOOSEN_VIDEOS_DATABASE_URL", url)
    config = Config(str(ALEMBIC_INI), ini_section="videos")
    command.upgrade(config, "head")
    assert {"video", "avaliacao", "curtida"} <= _tabelas(url)
    command.downgrade(config, "v0001")
    assert "avaliacao" not in _tabelas(url) and "video" in _tabelas(url)
    command.upgrade(config, "head")
    assert "avaliacao" in _tabelas(url)


def test_app_main_importa():
    import app.main

    rotas = {(caminho, m.upper()) for caminho, metodos in app.main.app.openapi()["paths"].items()
             for m in metodos}
    esperadas = {
        ("/api/v1/videos/{video_id}/avaliacao", "PUT"), ("/api/v1/videos/{video_id}/avaliacao", "DELETE"),
        ("/api/v1/videos/avaliacoes/minhas", "GET"), ("/api/v1/videos", "POST"),
        ("/api/v1/videos/{video_id}", "PATCH"), ("/api/v1/videos/{video_id}", "DELETE"),
        ("/api/v1/videos/exportar", "GET"), ("/api/v1/videos/importar", "POST"),
        ("/api/v1/historico/preferencias/categorias", "GET"), ("/api/v1/historico/recomendados", "GET"),
    }
    assert esperadas <= rotas
    assert os.environ["CHOOSEN_ENV"] == "test"


def test_migration_de_cobranca_sobe_e_desce(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'cobranca.db').as_posix()}"
    monkeypatch.setenv("CHOOSEN_COBRANCA_DATABASE_URL", url)
    config = Config(str(ALEMBIC_INI), ini_section="cobranca")
    command.upgrade(config, "head")
    assert {"consumo", "mensagem_enviada", "mensagem_recebida"} <= _tabelas(url)
    command.downgrade(config, "base")
    assert "consumo" not in _tabelas(url)
