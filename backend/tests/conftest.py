"""Fixtures: os sete bancos em SQLite temporário, criados pelas migrations.

Rode em ``backend/``: ``python -m pytest tests``. As migrations rodam uma vez por
sessão; cada teste recebe uma cópia dos arquivos e um ``create_app()`` novo.
"""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

BANCOS = {
    "CHOOSEN_DATABASE_URL": "autenticacao.db",
    "CHOOSEN_SHARED_DATABASE_URL": "compartilhado.db",
    "CHOOSEN_COMUNIDADES_DATABASE_URL": "comunidades.db",
    "CHOOSEN_VIDEOS_DATABASE_URL": "videos.db",
    "CHOOSEN_BUSCA_LISTAS_DATABASE_URL": "busca_listas.db",
    "CHOOSEN_HISTORICO_DATABASE_URL": "historico.db",
    "CHOOSEN_COBRANCA_DATABASE_URL": "cobranca.db",
}


def apontar_bancos(pasta: Path) -> None:
    for nome in list(os.environ):
        if nome.startswith("CHOOSEN_") or nome in ("DATABASE_URL", "CORS_ORIGINS"):
            del os.environ[nome]
    os.environ["CHOOSEN_ENV"] = "test"
    for variavel, arquivo in BANCOS.items():
        os.environ[variavel] = f"sqlite:///{(pasta / arquivo).as_posix()}"


# Antes de qualquer import de app.main (que monta um app na importação).
_PASTA_MODELO = Path(tempfile.mkdtemp(prefix="choosen-modelo-"))
apontar_bancos(_PASTA_MODELO)

from argon2 import PasswordHasher  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core import seguranca  # noqa: E402
from app.db.migrar import migrar  # noqa: E402

seguranca.definir_hasher(PasswordHasher(time_cost=1, memory_cost=8, parallelism=1))
migrar()

from app.main import create_app  # noqa: E402

SENHA = "senha-de-teste"


@dataclass
class Usuario:
    id: str
    headers: dict


@dataclass
class Ambiente:
    app: object
    cliente: TestClient
    admin: Usuario
    usuarios: dict = field(default_factory=dict)

    def cadastrar(self, nome: str, email: str) -> Usuario:
        r = self.cliente.post("/api/v1/auth/cadastro", json={"name": nome, "email": email, "password": SENHA})
        assert r.status_code == 201, r.text
        corpo = r.json()
        return Usuario(corpo["user"]["id"], {"Authorization": f"Bearer {corpo['token']}"})

    def criar_video(self, video_id: str, categoria: str, duracao: int = 300, **extra) -> dict:
        corpo = {"id": video_id, "title": f"Vídeo {video_id}", "category": categoria, "duration": duracao,
                 "communityId": "poli-usp", "nicheId": "basquete", **extra}
        r = self.cliente.post("/api/v1/videos", json=corpo, headers=self.admin.headers)
        assert r.status_code == 201, r.text
        return r.json()

    def assistir(self, usuario: Usuario, video_id: str, segundos: int) -> None:
        r = self.cliente.post("/api/v1/historico/visualizacoes", json={"findId": video_id, "seconds": segundos},
                              headers=usuario.headers)
        assert r.status_code == 201, r.text


@pytest.fixture
def amb(tmp_path):
    for arquivo in BANCOS.values():
        shutil.copy(_PASTA_MODELO / arquivo, tmp_path / arquivo)
    apontar_bancos(tmp_path)
    app = create_app()
    with TestClient(app) as cliente:
        ambiente = Ambiente(app, cliente, admin=None)
        ambiente.admin = ambiente.cadastrar("Admin", "admin@teste.com")
        with app.state.session_local() as db:
            db.execute(text("UPDATE usuario SET is_system_admin = :sim WHERE id = :id"),
                       {"sim": True, "id": ambiente.admin.id})
            db.commit()
        app.state.plataforma.comunidades.salvar_comunidade(
            "poli-usp", "Poli USP", "", [("basquete", "Basquete"), ("atletismo", "Atletismo")])
        app.state.plataforma.comunidades.salvar_comunidade("vida-de-pet", "Vida de Pet", "", [("rotina", "Rotina")])
        yield ambiente
    app.state.plataforma.fechar()
