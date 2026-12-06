"""Regras do serviço de Vídeos sobre o banco próprio ``choosen_videos``.

- O catálogo devolvido pela API tem só vídeos ``publicado``. Autor e avatar vêm
  de ``usuario_publico`` pela API de Dados Compartilhados.
- Curtidas e comentários são contados nas tabelas daqui; cada mudança publica
  VideoAtualizado com os contadores, que a infraestrutura grava em ``video_publico``.
- Uma reprodução grava ``reproducao`` e publica ReproducaoRegistrada, consumida
  pelo Histórico. Vídeos nunca chama o Histórico direto.
- Avaliações (nota 1 a 5) ficam só aqui; média e total saem no ``Video``.
- Gestão do catálogo (criar, editar, remover, importar, exportar) é do administrador;
  qualquer usuário publica vídeo por envio e edita/remove os próprios. A checagem de
  permissão fica na rota.
"""

from __future__ import annotations

import csv
import io
import json
import logging
import re
import shutil
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from uuid import uuid4

from sqlalchemy import Float, Integer, String, cast, delete, func, literal, null, select, union_all
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.core.relogio import agora_utc, tempo_relativo
from app.infraestrutura.catalogo import COMUNIDADE_PUBLICA, NICHO_PUBLICO, USUARIO_PUBLICO
from app.infraestrutura.cliente import ClienteDadosCompartilhados
from app.mensageria import (
    REPRODUCAO_REGISTRADA,
    VIDEO_ATUALIZADO,
    VIDEO_PUBLICADO,
    VIDEO_REMOVIDO,
    Mensagem,
    instante_iso,
    ler_instante,
)
from app.mensageria.outbox import Outbox

from . import midia
from .modelo import ArquivoMidia, Avaliacao, Comentario, Curtida, Reproducao, Video, VideoTabela

logger = logging.getLogger("choosen.videos")

MIN_WATCHED_SECONDS = 3
MAX_WATCHED_SECONDS = 90
MAX_COMENTARIO = 500


class VideoNotFoundError(LookupError):
    """O identificador não corresponde a um vídeo publicado do catálogo."""


class VideoJaExisteError(ValueError):
    """Já existe um vídeo (não removido) com o id pedido."""


class InvalidWatchedSecondsError(ValueError):
    """A duração enviada está fora do intervalo aceito para uma visualização."""


@dataclass(frozen=True, slots=True)
class PlaybackReceipt:
    video_id: str
    seconds_watched: int
    recorded_at: datetime


# Campos de importação/exportação (camelCase, como na API) → coluna de ``video``.
CAMPOS_ARQUIVO = {
    "id": "id",
    "title": "titulo",
    "caption": "legenda",
    "category": "categoria",
    "duration": "duracao_segundos",
    "communityId": "comunidade_id",
    "nicheId": "nicho_id",
    "authorId": "autor_id",
    "image": "thumbnail_url",
    "mediaUrl": "midia_url",
    "publishedAt": "publicado_em",
}
MAX_IMPORTACAO_BYTES = 2 * 1024 * 1024
MAX_IMPORTACAO_REGISTROS = 1000
MAX_ENVIO_BYTES = 300 * 1024**2  # 300 MB por vídeo enviado (os convertidos vão para o banco)
_OBRIGATORIAS = {"titulo", "categoria", "duracao_segundos", "comunidade_id"}
_ID_VALIDO = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
MAX_DURACAO = 86400


def _texto(valor) -> str | None:
    if valor is None:
        return None
    valor = str(valor).strip()
    return valor or None


# Planilhas executam células que começam com estes caracteres (CSV injection):
# no CSV exportado o texto ganha um "'" na frente, que a importação do CSV retira.
_INICIO_DE_FORMULA = ("=", "+", "-", "@", "\t", "\r")


def _com_escape(valor):
    # Também escapa "'=x" (vira "''=x"), senão a leitura tiraria a aspa que é do dado.
    if isinstance(valor, str) and valor.lstrip("'").startswith(_INICIO_DE_FORMULA):
        return f"'{valor}"
    return valor


def _sem_escape(valor):
    if isinstance(valor, str) and valor.startswith("'") and valor[1:].lstrip("'").startswith(_INICIO_DE_FORMULA):
        return valor[1:]
    return valor


def ler_arquivo(conteudo: bytes, formato: str | None = None) -> list[dict]:
    """JSON (lista de objetos) ou CSV com cabeçalho; devolve uma lista de dicts."""
    try:
        texto = conteudo.decode("utf-8-sig")
    except UnicodeDecodeError as erro:
        raise ValueError("O arquivo precisa estar em UTF-8.") from erro
    formato = (formato or ("json" if texto.lstrip()[:1] in "[{" else "csv")).lower()
    if formato == "json":
        try:
            dados = json.loads(texto)
        except json.JSONDecodeError as erro:
            raise ValueError(f"JSON inválido: {erro.msg}.") from erro
        except RecursionError:
            raise ValueError("JSON inválido: aninhamento profundo demais.") from None
        if isinstance(dados, dict):
            dados = dados.get("videos")
        if not isinstance(dados, list) or not all(isinstance(d, dict) for d in dados):
            raise ValueError("O JSON deve ser uma lista de vídeos.")
        return dados
    if formato == "csv":
        return [{k: _sem_escape(v) for k, v in linha.items()} for linha in csv.DictReader(io.StringIO(texto))]
    raise ValueError("Formato deve ser json ou csv.")


def escrever_arquivo(registros: list[dict], formato: str) -> str:
    if formato == "json":
        return json.dumps(registros, ensure_ascii=False, indent=2)
    saida = io.StringIO()
    escritor = csv.DictWriter(saida, fieldnames=list(CAMPOS_ARQUIVO), lineterminator="\n")
    escritor.writeheader()
    escritor.writerows({k: ("" if v is None else _com_escape(v)) for k, v in r.items()} for r in registros)
    return saida.getvalue()


def _contar(sessao: Session, modelo, video_id: str) -> int:
    return sessao.scalar(select(func.count()).select_from(modelo).where(modelo.video_id == video_id)) or 0


def _agregados(sessao: Session, ids: list[str], usuario_id: str | None):
    """Notas, minha nota, curtidas, comentários e arquivos de vários vídeos numa consulta só.

    Com o banco longe do servidor (Render nos EUA, banco em São Paulo), cada consulta
    é uma ida e volta; as cinco separadas custavam perto de 1 s por lista.
    Devolve ``(resumo, minhas, curtidas, comentarios, tamanhos, curti)``; ``curti`` é o
    conjunto de vídeos que ``usuario_id`` curtiu.
    """
    resumo, minhas, curtidas, comentarios, tamanhos, curti = {}, {}, {}, {}, {}, set()
    if not ids:
        return resumo, minhas, curtidas, comentarios, tamanhos, curti

    def linha(video_id, tipo, numero, inteiro, texto):
        return [video_id.label("video_id"), literal(tipo, String).label("tipo"),
                cast(numero, Float).label("numero"), cast(inteiro, Integer).label("inteiro"),
                cast(texto, String).label("texto")]

    partes = [
        select(*linha(Avaliacao.video_id, "n", func.avg(Avaliacao.nota), func.count(), null()))
        .where(Avaliacao.video_id.in_(ids)).group_by(Avaliacao.video_id),
        select(*linha(Curtida.video_id, "c", null(), func.count(), null()))
        .where(Curtida.video_id.in_(ids)).group_by(Curtida.video_id),
        select(*linha(Comentario.video_id, "k", null(), func.count(), null()))
        .where(Comentario.video_id.in_(ids)).group_by(Comentario.video_id),
        select(*linha(ArquivoMidia.video_id, "f", null(), ArquivoMidia.tamanho, ArquivoMidia.nome))
        .where(ArquivoMidia.video_id.in_(ids)),
    ]
    if usuario_id is not None:
        partes.append(select(*linha(Avaliacao.video_id, "m", Avaliacao.nota, null(), Avaliacao.comentario))
                      .where(Avaliacao.video_id.in_(ids), Avaliacao.usuario_id == usuario_id))
        partes.append(select(*linha(Curtida.video_id, "l", null(), null(), null()))
                      .where(Curtida.video_id.in_(ids), Curtida.usuario_id == usuario_id))
    for video_id, tipo, numero, inteiro, texto in sessao.execute(union_all(*partes)):
        if tipo == "n":
            resumo[video_id] = (numero, inteiro)
        elif tipo == "m":
            minhas[video_id] = (int(numero), texto)
        elif tipo == "c":
            curtidas[video_id] = inteiro
        elif tipo == "k":
            comentarios[video_id] = inteiro
        elif tipo == "l":
            curti.add(video_id)
        else:
            tamanhos.setdefault(video_id, {})[texto] = inteiro
    return resumo, minhas, curtidas, comentarios, tamanhos, curti


class VideoService:
    def __init__(self, fabrica: sessionmaker, outbox: Outbox, dados: ClienteDadosCompartilhados,
                 midia_dir: Path | None = None) -> None:
        self._fabrica = fabrica
        self._outbox = outbox
        self._dados = dados
        self.midia_dir = midia_dir.resolve() if midia_dir else None

    # --- consulta --------------------------------------------------------------

    def list_videos(self, *, category: str | None = None, community_id: str | None = None,
                    niche_ids: Sequence[str] = (), usuario_id: str | None = None,
                    ordenar: str | None = None, nota_minima: float | None = None) -> list[Video]:
        consulta = select(VideoTabela).where(VideoTabela.status == "publicado")
        if category is not None and category.strip():
            consulta = consulta.where(func.lower(VideoTabela.categoria) == category.strip().casefold())
        if community_id is not None:
            consulta = consulta.where(VideoTabela.comunidade_id == community_id.strip())
        if niche_ids:
            consulta = consulta.where(VideoTabela.nicho_id.in_(list(niche_ids)))
        consulta = consulta.order_by(VideoTabela.publicado_em.desc(), VideoTabela.id)
        with self._fabrica() as sessao:
            linhas = list(sessao.scalars(consulta))
            videos = self._montar(sessao, linhas, usuario_id)
        if nota_minima is not None:
            videos = [v for v in videos if v.media_avaliacao is not None and v.media_avaliacao >= nota_minima]
        if ordenar == "avaliacao":
            # sort estável: empate mantém a ordem por publicação
            videos.sort(key=lambda v: (v.media_avaliacao is None, -(v.media_avaliacao or 0),
                                       -v.total_avaliacoes))
        return videos

    def get_video(self, video_id: str, usuario_id: str | None = None) -> Video:
        with self._fabrica() as sessao:
            linha = sessao.get(VideoTabela, video_id)
            if linha is None or linha.status != "publicado":
                raise VideoNotFoundError(video_id)
            return self._montar(sessao, [linha], usuario_id)[0]

    def meus_videos(self, autor_id: str) -> list[Video]:
        """Vídeos publicados do autor, mais recentes primeiro."""
        consulta = (select(VideoTabela).where(VideoTabela.status == "publicado", VideoTabela.autor_id == autor_id)
                    .order_by(VideoTabela.publicado_em.desc(), VideoTabela.id))
        with self._fabrica() as sessao:
            return self._montar(sessao, list(sessao.scalars(consulta)), autor_id)

    def autor_de(self, video_id: str) -> str:
        linha = self._existe(video_id)
        if linha is None or linha.status == "removido":
            raise VideoNotFoundError(video_id)
        return linha.autor_id

    def arquivo_capa(self, video_id: str) -> Path:
        self.get_video(video_id)  # só vídeo publicado
        return self._em_cache(video_id, "capa.jpg")

    def arquivo_midia(self, video_id: str, q: int) -> Path:
        """Arquivo de um vídeo publicado; VideoNotFoundError se removido, rascunho ou sem arquivo."""
        with self._fabrica() as sessao:
            linha = sessao.get(VideoTabela, video_id)
            if linha is None or linha.status != "publicado":
                raise VideoNotFoundError(video_id)
        return self._em_cache(video_id, f"{q}.mp4")

    def _em_cache(self, video_id: str, nome: str) -> Path:
        """Caminho na pasta (cache); se não estiver lá, traz do banco e grava antes de devolver."""
        if self.midia_dir is None or not midia._ID_VALIDO.match(video_id):
            raise VideoNotFoundError(video_id)
        if (existente := midia._dentro(self.midia_dir, video_id, nome)) is not None:
            return existente
        caminho = self.midia_dir / video_id / nome
        with self._fabrica() as sessao:
            conteudo = sessao.scalar(select(ArquivoMidia.conteudo).where(
                ArquivoMidia.video_id == video_id, ArquivoMidia.nome == nome))
        if conteudo is None:
            raise VideoNotFoundError(video_id)
        caminho.parent.mkdir(parents=True, exist_ok=True)
        provisorio = caminho.with_name(f".{nome}.{uuid4().hex}")
        provisorio.write_bytes(conteudo)
        provisorio.replace(caminho)
        return caminho

    def _autores(self, autor_ids: set[str]) -> dict[str, dict]:
        if not autor_ids:
            return {}
        try:
            perfis = self._dados.listar(USUARIO_PUBLICO, usuario_id=sorted(autor_ids))
        except Exception as erro:  # noqa: BLE001 - catálogo continua sem o nome do autor
            logger.warning("usuario_publico indisponível (%s).", type(erro).__name__)
            return {}
        return {p["usuario_id"]: p for p in perfis}

    def _avaliacoes(self, sessao: Session, ids: list[str], usuario_id: str | None):
        if not ids:
            return {}, {}
        resumo = {vid: (media, total) for vid, media, total in sessao.execute(
            select(Avaliacao.video_id, func.avg(Avaliacao.nota), func.count())
            .where(Avaliacao.video_id.in_(ids)).group_by(Avaliacao.video_id))}
        minhas = {}
        if usuario_id is not None:
            minhas = {vid: (nota, comentario) for vid, nota, comentario in sessao.execute(
                select(Avaliacao.video_id, Avaliacao.nota, Avaliacao.comentario)
                .where(Avaliacao.video_id.in_(ids), Avaliacao.usuario_id == usuario_id))}
        return resumo, minhas

    def _montar(self, sessao: Session, linhas: list[VideoTabela], usuario_id: str | None = None) -> list[Video]:
        autores = self._autores({l.autor_id for l in linhas})
        ids = [l.id for l in linhas]
        resumo, minhas, curtidas, comentarios, tamanhos, curti = _agregados(sessao, ids, usuario_id)
        agora = agora_utc()
        videos = []
        for l in linhas:
            autor = autores.get(l.autor_id, {})
            videos.append(Video(
                id=l.id, title=l.titulo, category=l.categoria, community_id=l.comunidade_id,
                niche_id=l.nicho_id, author=autor.get("username", ""), avatar=autor.get("foto_url") or None,
                image=l.thumbnail_url, caption=l.legenda, likes=curtidas.get(l.id, 0),
                comment_count=comentarios.get(l.id, 0),
                posted_at=tempo_relativo(l.publicado_em, agora), duration=l.duracao_segundos,
                media_url=l.midia_url,
                media_avaliacao=round(float(resumo[l.id][0]), 2) if l.id in resumo else None,
                total_avaliacoes=resumo.get(l.id, (None, 0))[1],
                minha_avaliacao=minhas.get(l.id, (None, None))[0],
                meu_comentario=minhas.get(l.id, (None, None))[1],
                minha_curtida=l.id in curti,
                midias=tuple(midia.midias(tamanhos.get(l.id, {}), l.id, l.duracao_segundos)),
            ))
        return videos

    # --- escrita ---------------------------------------------------------------

    def _conteudo(self, sessao: Session, linha: VideoTabela) -> dict:
        autor = self._autores({linha.autor_id}).get(linha.autor_id, {})
        sessao.flush()  # a média já conta a avaliação desta transação
        media, total = self._avaliacoes(sessao, [linha.id], None)[0].get(linha.id, (None, 0))
        return {
            "video_id": linha.id,
            "autor_id": linha.autor_id,
            "autor_username": autor.get("username", ""),
            "comunidade_id": linha.comunidade_id,
            "nicho_id": linha.nicho_id,
            "titulo": linha.titulo,
            "categoria": linha.categoria,
            "duracao_segundos": linha.duracao_segundos,
            "thumbnail_url": linha.thumbnail_url,
            "legenda": linha.legenda or "",
            "media_avaliacao": round(float(media), 2) if media is not None else None,
            "total_avaliacoes": total,
            "curtidas": _contar(sessao, Curtida, linha.id),
            "comentarios": _contar(sessao, Comentario, linha.id),
            "publicado_em": instante_iso(linha.publicado_em or agora_utc()),
            "atualizado_em": instante_iso(agora_utc()),
        }

    def salvar_video(self, *, video_id: str, autor_id: str, comunidade_id: str, nicho_id: str | None,
                     titulo: str, legenda: str, categoria: str, duracao_segundos: int,
                     thumbnail_url: str | None, midia_url: str | None = None,
                     publicado_em: datetime | None = None, criar: bool = False) -> None:
        """Cria ou atualiza um vídeo já publicado; publica VideoPublicado/VideoAtualizado.

        ``criar=True`` (POST): a checagem de id e o INSERT ficam na mesma transação;
        id publicado, ou inserido por outro pedido antes do flush, vira VideoJaExisteError.
        """
        try:
            self._salvar(video_id, autor_id, comunidade_id, nicho_id, titulo, legenda, categoria,
                         duracao_segundos, thumbnail_url, midia_url, publicado_em, criar)
        except IntegrityError as erro:
            if criar:
                raise VideoJaExisteError(video_id) from erro
            raise

    def _salvar(self, video_id, autor_id, comunidade_id, nicho_id, titulo, legenda, categoria,
                duracao_segundos, thumbnail_url, midia_url, publicado_em, criar) -> None:
        with self._fabrica.begin() as sessao:
            linha = sessao.get(VideoTabela, video_id)
            if criar and linha is not None and linha.status != "removido":
                raise VideoJaExisteError(video_id)
            novo = linha is None or linha.status != "publicado"
            if linha is None:
                linha = VideoTabela(id=video_id)
                sessao.add(linha)
            linha.autor_id = autor_id
            linha.comunidade_id = comunidade_id
            linha.nicho_id = nicho_id
            linha.titulo = titulo
            linha.legenda = legenda
            linha.categoria = categoria
            linha.duracao_segundos = duracao_segundos
            linha.thumbnail_url = thumbnail_url
            linha.midia_url = midia_url
            linha.status = "publicado"
            linha.publicado_em = publicado_em or linha.publicado_em or agora_utc()
            sessao.flush()
            self._outbox.registrar(sessao, VIDEO_PUBLICADO if novo else VIDEO_ATUALIZADO, video_id,
                                   self._conteudo(sessao, linha))

    def _publicado(self, sessao: Session, video_id: str) -> VideoTabela:
        linha = sessao.get(VideoTabela, video_id)
        if linha is None or linha.status != "publicado":
            raise VideoNotFoundError(video_id)
        return linha

    def curtir(self, video_id: str, usuario_id: str, curtir: bool = True) -> Video:
        with self._fabrica.begin() as sessao:
            linha = self._publicado(sessao, video_id)
            atual = sessao.get(Curtida, (video_id, usuario_id))
            if curtir and atual is None:
                sessao.add(Curtida(video_id=video_id, usuario_id=usuario_id, criada_em=agora_utc()))
            elif not curtir and atual is not None:
                sessao.delete(atual)
            else:
                linha = None
            if linha is not None:
                sessao.flush()
                self._outbox.registrar(sessao, VIDEO_ATUALIZADO, video_id, self._conteudo(sessao, linha))
        return self.get_video(video_id, usuario_id)

    def comentar(self, video_id: str, usuario_id: str, texto: str) -> Video:
        texto = (texto or "").strip()
        if not texto or len(texto) > MAX_COMENTARIO:
            raise ValueError(f"O comentário deve ter de 1 a {MAX_COMENTARIO} caracteres.")
        with self._fabrica.begin() as sessao:
            linha = self._publicado(sessao, video_id)
            sessao.add(Comentario(id=str(uuid4()), video_id=video_id, usuario_id=usuario_id, texto=texto,
                                  criado_em=agora_utc()))
            sessao.flush()
            self._outbox.registrar(sessao, VIDEO_ATUALIZADO, video_id, self._conteudo(sessao, linha))
        return self.get_video(video_id, usuario_id)

    def comentarios(self, video_id: str, limite: int = 200) -> list[dict]:
        """Comentários de um vídeo publicado, mais recentes primeiro, com o autor."""
        with self._fabrica() as sessao:
            self._publicado(sessao, video_id)
            linhas = list(sessao.scalars(
                select(Comentario).where(Comentario.video_id == video_id)
                .order_by(Comentario.criado_em.desc(), Comentario.id).limit(limite)))
        autores = self._autores({l.usuario_id for l in linhas})
        agora = agora_utc()
        return [{
            "id": l.id,
            "author": autores.get(l.usuario_id, {}).get("username", ""),
            "avatar": autores.get(l.usuario_id, {}).get("foto_url") or None,
            "text": l.texto,
            "postedAt": tempo_relativo(l.criado_em, agora),
        } for l in linhas]

    # --- avaliação -------------------------------------------------------------------

    def avaliar(self, video_id: str, usuario_id: str, nota: int, comentario: str | None = None) -> Video:
        if isinstance(nota, bool) or not isinstance(nota, int) or not 1 <= nota <= 5:
            raise ValueError("A nota deve ser um inteiro de 1 a 5.")
        comentario = _texto(comentario)
        if comentario is not None and len(comentario) > MAX_COMENTARIO:
            raise ValueError(f"O comentário deve ter até {MAX_COMENTARIO} caracteres.")

        def gravar() -> None:
            with self._fabrica.begin() as sessao:
                linha = self._publicado(sessao, video_id)
                sessao.merge(Avaliacao(video_id=video_id, usuario_id=usuario_id, nota=nota,
                                       comentario=comentario, avaliado_em=agora_utc()))
                # A busca ordena por avaliação a partir de video_publico (F6).
                self._outbox.registrar(sessao, VIDEO_ATUALIZADO, video_id, self._conteudo(sessao, linha))

        try:
            gravar()
        except IntegrityError:
            gravar()  # PUT concorrente inseriu antes; agora o merge acha a linha e atualiza
        return self.get_video(video_id, usuario_id)

    def remover_avaliacao(self, video_id: str, usuario_id: str) -> Video:
        with self._fabrica.begin() as sessao:
            linha = self._publicado(sessao, video_id)
            r = sessao.execute(delete(Avaliacao).where(Avaliacao.video_id == video_id,
                                                       Avaliacao.usuario_id == usuario_id))
            if r.rowcount:
                self._outbox.registrar(sessao, VIDEO_ATUALIZADO, video_id, self._conteudo(sessao, linha))
        return self.get_video(video_id, usuario_id)

    def minhas_avaliacoes(self, usuario_id: str) -> list[dict]:
        """Histórico de avaliações do usuário, mais recente primeiro (só vídeos publicados)."""
        with self._fabrica() as sessao:
            linhas = sessao.execute(
                select(Avaliacao, VideoTabela.titulo).join(VideoTabela, VideoTabela.id == Avaliacao.video_id)
                .where(Avaliacao.usuario_id == usuario_id, VideoTabela.status == "publicado")
                .order_by(Avaliacao.avaliado_em.desc(), Avaliacao.video_id))
            return [{"video_id": a.video_id, "titulo": titulo, "nota": a.nota, "comentario": a.comentario,
                     "avaliado_em": a.avaliado_em} for a, titulo in linhas]

    # --- gestão do catálogo (administrador) ------------------------------------------

    def _validar(self, dados: dict) -> dict:
        """Normaliza os campos de um vídeo e confere as referências no banco compartilhado."""
        d = {k: dados.get(k) for k in CAMPOS_ARQUIVO.values()}
        d["id"] = _texto(d["id"])
        if d["id"] is not None and not _ID_VALIDO.match(d["id"]):
            raise ValueError("id deve ter até 80 letras, dígitos, '-' ou '_'.")
        d["titulo"] = _texto(d["titulo"])
        if d["titulo"] is None or len(d["titulo"]) > 120:
            raise ValueError("title deve ter de 1 a 120 caracteres.")
        d["legenda"] = _texto(d["legenda"]) or ""
        d["categoria"] = _texto(d["categoria"])
        if d["categoria"] is None or len(d["categoria"]) > 40:
            raise ValueError("category deve ter de 1 a 40 caracteres.")
        d["categoria"] = d["categoria"].casefold()
        duracao = d["duracao_segundos"]
        try:
            if isinstance(duracao, bool) or (isinstance(duracao, float) and not duracao.is_integer()):
                raise ValueError
            d["duracao_segundos"] = int(duracao) if isinstance(duracao, (int, float)) else int(str(duracao).strip())
        except (TypeError, ValueError):
            raise ValueError("duration deve ser um inteiro em segundos.") from None
        if not 1 <= d["duracao_segundos"] <= MAX_DURACAO:
            raise ValueError(f"duration deve estar entre 1 e {MAX_DURACAO} segundos.")
        for campo in ("comunidade_id", "nicho_id", "autor_id", "thumbnail_url", "midia_url"):
            d[campo] = _texto(d[campo])
        if d["comunidade_id"] is None or self._dados.obter(COMUNIDADE_PUBLICA, d["comunidade_id"]) is None:
            raise ValueError("communityId não corresponde a uma comunidade.")
        if d["nicho_id"] is not None:
            nicho = self._dados.obter(NICHO_PUBLICO, d["nicho_id"])
            if nicho is None or nicho["comunidade_id"] != d["comunidade_id"]:
                raise ValueError("nicheId não pertence à comunidade.")
        if d["autor_id"] is None or self._dados.obter(USUARIO_PUBLICO, d["autor_id"]) is None:
            raise ValueError("authorId não corresponde a um usuário.")
        publicado = d["publicado_em"]
        if isinstance(publicado, str):
            publicado = _texto(publicado)
            try:
                publicado = ler_instante(publicado) if publicado else None
            except ValueError:
                raise ValueError("publishedAt deve estar em ISO-8601.") from None
            if publicado is not None and publicado.tzinfo is None:
                raise ValueError("publishedAt deve ter fuso horário.")
        elif publicado is not None and not isinstance(publicado, datetime):
            raise ValueError("publishedAt deve estar em ISO-8601.")
        d["publicado_em"] = publicado
        return d

    def _existe(self, video_id: str) -> VideoTabela | None:
        with self._fabrica() as sessao:
            linha = sessao.get(VideoTabela, video_id)
            if linha is not None:
                sessao.expunge(linha)
            return linha

    def _gravar(self, d: dict, criar: bool = False) -> None:
        self.salvar_video(criar=criar, video_id=d["id"], autor_id=d["autor_id"], comunidade_id=d["comunidade_id"],
                          nicho_id=d["nicho_id"], titulo=d["titulo"], legenda=d["legenda"],
                          categoria=d["categoria"], duracao_segundos=d["duracao_segundos"],
                          thumbnail_url=d["thumbnail_url"], midia_url=d["midia_url"],
                          publicado_em=d["publicado_em"])

    def criar_video(self, dados: dict, autor_padrao: str) -> Video:
        # Restaurar um removido mantém o autor antigo (como no import).
        video_id = _texto(dados.get("id"))
        atual = self._existe(video_id) if video_id else None
        anterior = atual.autor_id if atual is not None and atual.status == "removido" else None
        d = self._validar({**dados, "autor_id": dados.get("autor_id") or anterior or autor_padrao})
        if d["id"] is None:
            d["id"] = uuid4().hex
        self._gravar(d, criar=True)
        return self.get_video(d["id"])

    def preparar_envio(self, origem: Path, dados: dict, autor_id: str) -> dict:
        """Parte rápida do envio: lê duração e tamanho do arquivo e confere os campos (ValueError se algo
        não serve). Devolve o que :meth:`concluir_envio` precisa; ainda não grava nada."""
        if self.midia_dir is None:
            raise ValueError("Envio de vídeo indisponível: pasta de mídia não configurada.")
        duracao, lado_menor = midia.sondar(origem)
        video_id = uuid4().hex
        d = self._validar({**dados, "id": video_id, "autor_id": autor_id, "duracao_segundos": duracao,
                           "thumbnail_url": f"/api/v1/videos/{video_id}/capa", "midia_url": None,
                           "publicado_em": None})
        return {**d, "_lado_menor": lado_menor}

    def concluir_envio(self, origem: Path, preparado: dict) -> Video:
        """Parte demorada (ffmpeg): converte, guarda os arquivos no banco e publica com o usuário como autor.

        Se algo falha, nada fica no disco nem no banco."""
        d = {k: v for k, v in preparado.items() if k != "_lado_menor"}
        video_id, duracao = d["id"], d["duracao_segundos"]
        provisoria, final = self.midia_dir / f".envio-{video_id}", self.midia_dir / video_id
        try:
            midia.converter(origem, provisoria, preparado["_lado_menor"], duracao)
            with self._fabrica.begin() as sessao:
                for arquivo in provisoria.iterdir():
                    conteudo = arquivo.read_bytes()
                    sessao.add(ArquivoMidia(video_id=video_id, nome=arquivo.name, tamanho=len(conteudo),
                                            conteudo=conteudo))
            provisoria.rename(final)
            self._gravar(d, criar=True)
        except BaseException:
            shutil.rmtree(provisoria, ignore_errors=True)
            shutil.rmtree(final, ignore_errors=True)
            self._apagar_arquivos(video_id)
            raise
        return self.get_video(video_id)

    def atualizar_video(self, video_id: str, parcial: dict) -> Video:
        atual = self._existe(video_id)
        if atual is None or atual.status == "removido":
            raise VideoNotFoundError(video_id)
        base = {coluna: getattr(atual, coluna) for coluna in CAMPOS_ARQUIVO.values()}
        d = self._validar({**base, **parcial, "id": video_id})
        self._gravar(d)
        return self.get_video(video_id)

    def remover_video(self, video_id: str) -> None:
        """Remoção lógica: ``status=removido`` e VideoRemovido (sai de ``video_publico``)."""
        with self._fabrica.begin() as sessao:
            linha = sessao.get(VideoTabela, video_id)
            if linha is None or linha.status == "removido":
                raise VideoNotFoundError(video_id)
            linha.status = "removido"
            self._outbox.registrar(sessao, VIDEO_REMOVIDO, video_id, {"video_id": video_id})
        self._apagar_arquivos(video_id)

    def _apagar_arquivos(self, video_id: str) -> None:
        with self._fabrica.begin() as sessao:
            sessao.execute(delete(ArquivoMidia).where(ArquivoMidia.video_id == video_id))
        if self.midia_dir is not None and midia._ID_VALIDO.match(video_id):
            shutil.rmtree(self.midia_dir / video_id, ignore_errors=True)

    def exportar(self) -> list[dict]:
        """Os vídeos publicados, com os campos de :data:`CAMPOS_ARQUIVO`."""
        with self._fabrica() as sessao:
            linhas = sessao.scalars(select(VideoTabela).where(VideoTabela.status == "publicado")
                                    .order_by(VideoTabela.publicado_em.desc(), VideoTabela.id))
            registros = []
            for l in linhas:
                r = {campo: getattr(l, coluna) for campo, coluna in CAMPOS_ARQUIVO.items()}
                r["publishedAt"] = instante_iso(l.publicado_em) if l.publicado_em else None
                registros.append(r)
            return registros

    def importar(self, registros: list[dict], autor_padrao: str) -> dict:
        """Cria ou atualiza cada registro (pelo ``id``); um erro não impede os outros."""
        relatorio = {"criados": 0, "atualizados": 0, "restaurados": 0, "erros": []}
        for numero, registro in enumerate(registros, start=1):
            # Só as colunas presentes e preenchidas mudam (célula vazia do CSV = manter);
            # null de JSON limpa um campo opcional, mas não um obrigatório.
            presentes = {coluna: valor for campo, coluna in CAMPOS_ARQUIVO.items()
                         if campo in registro and not (isinstance(valor := registro[campo], str) and not valor.strip())
                         and not (valor is None and coluna in _OBRIGATORIAS)}
            try:
                video_id = _texto(presentes.get("id"))
                atual = self._existe(video_id) if video_id else None
                if atual is None:
                    dados = {**presentes, "autor_id": _texto(presentes.get("autor_id")) or autor_padrao}
                else:  # existente (publicado ou removido): mescla como no PATCH, mantém o autor
                    base = {coluna: getattr(atual, coluna) for coluna in CAMPOS_ARQUIVO.values()}
                    dados = {**base, **{k: v for k, v in presentes.items() if not (k == "autor_id" and v is None)}}
                d = self._validar(dados)
                d["id"] = d["id"] or uuid4().hex
                self._gravar(d)
            # Cada gravação tem a própria transação: o erro desfaz só esta linha.
            except (ValueError, TypeError, SQLAlchemyError) as erro:
                if isinstance(erro, IntegrityError):
                    mensagem = "id criado por outra operação; tente de novo"
                elif isinstance(erro, ValueError):
                    mensagem = str(erro)
                else:
                    logger.exception("Falha ao importar o registro %s", numero)
                    mensagem = "não foi possível gravar este registro"
                relatorio["erros"].append({"linha": numero, "id": _texto(registro.get("id")), "mensagem": mensagem})
                continue
            chave = "criados" if atual is None else "restaurados" if atual.status == "removido" else "atualizados"
            relatorio[chave] += 1
        return relatorio

    def registrar_reproducao(self, *, usuario_id: str, video_id: str, segundos: int) -> PlaybackReceipt:
        agora = agora_utc()
        with self._fabrica.begin() as sessao:
            self._publicado(sessao, video_id)
            reproducao_id = str(uuid4())
            sessao.add(Reproducao(id=reproducao_id, video_id=video_id, usuario_id=usuario_id,
                                  segundos_assistidos=segundos, iniciada_em=agora))
            self._outbox.registrar(sessao, REPRODUCAO_REGISTRADA, video_id, {
                "reproducao_id": reproducao_id,
                "video_id": video_id,
                "usuario_id": usuario_id,
                "segundos_assistidos": segundos,
                "iniciada_em": instante_iso(agora),
            })
        return PlaybackReceipt(video_id=video_id, seconds_watched=segundos, recorded_at=agora)

    # --- consumidor ----------------------------------------------------------------

    def ao_remover_usuario(self, sessao: Session, mensagem: Mensagem) -> None:
        """UsuarioRemovido: tira os vídeos do autor do catálogo e apaga as interações dele."""
        usuario_id = mensagem.conteudo["usuario_id"]
        afetados = set(sessao.scalars(select(Curtida.video_id).where(Curtida.usuario_id == usuario_id)))
        afetados |= set(sessao.scalars(select(Comentario.video_id).where(Comentario.usuario_id == usuario_id)))
        sessao.execute(delete(Curtida).where(Curtida.usuario_id == usuario_id))
        sessao.execute(delete(Comentario).where(Comentario.usuario_id == usuario_id))
        sessao.execute(delete(Avaliacao).where(Avaliacao.usuario_id == usuario_id))
        sessao.execute(delete(Reproducao).where(Reproducao.usuario_id == usuario_id))
        do_autor = sessao.scalars(select(VideoTabela).where(VideoTabela.autor_id == usuario_id,
                                                            VideoTabela.status != "removido")).all()
        for linha in do_autor:
            linha.status = "removido"
            afetados.discard(linha.id)
            self._outbox.registrar(sessao, VIDEO_REMOVIDO, linha.id, {"video_id": linha.id})
        sessao.flush()
        for video_id in sorted(afetados):
            linha = sessao.get(VideoTabela, video_id)
            if linha is not None and linha.status == "publicado":
                self._outbox.registrar(sessao, VIDEO_ATUALIZADO, video_id, self._conteudo(sessao, linha))


class PlaybackService:
    """Valida a reprodução e a registra (o Histórico recebe por mensagem)."""

    def __init__(self, videos: VideoService) -> None:
        self._videos = videos

    def register_view(self, *, user_id: str, video_id: str, seconds_watched: int) -> PlaybackReceipt:
        self._videos.get_video(video_id)
        if (
            isinstance(seconds_watched, bool)
            or not isinstance(seconds_watched, int)
            or not MIN_WATCHED_SECONDS <= seconds_watched <= MAX_WATCHED_SECONDS
        ):
            raise InvalidWatchedSecondsError(
                f"seconds_watched deve ser um inteiro entre {MIN_WATCHED_SECONDS} "
                f"e {MAX_WATCHED_SECONDS}."
            )
        return self._videos.registrar_reproducao(usuario_id=user_id, video_id=video_id,
                                                 segundos=seconds_watched)
