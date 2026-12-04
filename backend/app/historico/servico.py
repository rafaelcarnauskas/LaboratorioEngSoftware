# Regras do Serviço de Histórico e do Serviço de Tempo de Uso.
# Mesmas regras de frontend/src/5-historico/modelo (usage.js e useHistory.js).
# Toda função que depende do relógio recebe `agora` (epoch em ms).
from dataclasses import replace
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.infraestrutura.catalogo import USUARIO_PUBLICO, VIDEO_PUBLICO
from app.mensageria import VISUALIZACAO_REGISTRADA, ler_instante

from .modelo import LEMBRETES, PreferenciaTempo, RepositorioNaSessao, Visualizacao, apagar_usuario

FUSO = ZoneInfo("America/Sao_Paulo")
MAX_SEGUNDOS = 86400
MAX_VISUALIZACOES = 100
OPCOES_LIMITE = (30, 45, 60, 90, 120)
DIAS = ("Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom")  # indexado por weekday()
MESES = ("janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho",
         "agosto", "setembro", "outubro", "novembro", "dezembro")


def _data(ms):
    return datetime.fromtimestamp(ms / 1000, FUSO)


def chave_dia(ms):
    return _data(ms).date().isoformat()


def rotulo_grupo(ms, agora):
    dia = _data(ms).date()
    hoje = _data(agora).date()
    if dia == hoje:
        return "Hoje"
    if dia == hoje - timedelta(days=1):
        return "Ontem"
    return f"{dia.day} de {MESES[dia.month - 1]} de {dia.year}"


def _mesmo_dia(v, nova):
    return v.find_id == nova.find_id and chave_dia(v.assistido_em) == chave_dia(nova.assistido_em)


def mesclar(visualizacoes, nova):
    """Uma entrada por (find, dia local): revisitar no mesmo dia soma os segundos e avança o
    instante; outro dia vira outra entrada, para o tempo de tela cair no dia certo."""
    existente = next((v for v in visualizacoes if _mesmo_dia(v, nova)), None)
    outras = [v for v in visualizacoes if not _mesmo_dia(v, nova)]
    if existente is not None:
        nova = Visualizacao(
            find_id=nova.find_id,
            segundos=min(existente.segundos + nova.segundos, MAX_SEGUNDOS),
            assistido_em=max(existente.assistido_em, nova.assistido_em),
        )
    todas = sorted([nova, *outras], key=lambda v: v.assistido_em, reverse=True)
    return todas[:MAX_VISUALIZACOES]


def minutos_do_dia(visualizacoes, dia):
    segundos = sum(v.segundos for v in visualizacoes if chave_dia(v.assistido_em) == dia)
    return round(segundos / 60)


def uso_semanal(visualizacoes, agora):
    hoje = _data(agora).date()
    semana = []
    for i in range(7):
        dia = hoje - timedelta(days=6 - i)
        chave = dia.isoformat()
        semana.append({
            "day": DIAS[dia.weekday()],
            "dayKey": chave,
            "minutes": minutos_do_dia(visualizacoes, chave),
            "current": i == 6,
        })
    return semana


def estado_limite(minutos, limite):
    bruto = round(minutos / limite * 100) if limite > 0 else 0
    passou = minutos >= limite
    return {
        "rawPercentage": bruto,
        "clampedPercentage": min(max(bruto, 0), 100),
        "remainingMinutes": max(limite - minutos, 0),
        "isOverLimit": passou,
        "status": "Limite atingido" if passou else "Dentro do limite",
    }


def agrupar_historico(visualizacoes, agora):
    grupos = {}
    for v in sorted(visualizacoes, key=lambda v: v.assistido_em, reverse=True):
        grupos.setdefault(rotulo_grupo(v.assistido_em, agora), []).append(v)
    return [{"label": rotulo, "items": itens} for rotulo, itens in grupos.items()]


# --- operações usadas pela API ---

def registrar_visualizacao(repo, usuario, find_id, segundos, assistido_em, outbox=None):
    """Com ``outbox`` (e ``repo`` na sessão), publica VisualizacaoRegistrada com o incremento."""
    if not find_id:
        raise ValueError("findId vazio")
    if not 0 < segundos <= MAX_SEGUNDOS:
        raise ValueError("segundos fora do intervalo")
    nova = Visualizacao(find_id, segundos, assistido_em)
    atual = mesclar(repo.visualizacoes(usuario), nova)
    repo.salvar_visualizacoes(usuario, atual)
    if outbox is not None:
        outbox.registrar(repo.sessao, VISUALIZACAO_REGISTRADA, find_id,
                         {"usuario_id": usuario, "video_id": find_id, "segundos": segundos})
    # Sem a entrada (antiga demais para caber nas 100), devolve a própria visualização.
    return next((v for v in atual if _mesmo_dia(v, nova)), nova)


def historico(repo, usuario, agora):
    return agrupar_historico(repo.visualizacoes(usuario), agora)


def visualizacoes(repo, usuario, limite=MAX_VISUALIZACOES):
    """Todas as entradas (uma por vídeo e dia), mais recentes primeiro."""
    return sorted(repo.visualizacoes(usuario), key=lambda v: v.assistido_em, reverse=True)[:limite]


def recentes(repo, usuario, limite=4):
    """Um item por vídeo (a entrada mais recente), mais recentes primeiro."""
    vistos, saida = set(), []
    for v in visualizacoes(repo, usuario):
        if v.find_id not in vistos:
            vistos.add(v.find_id)
            saida.append(v)
    return saida[:limite]


def limpar_historico(repo, usuario):
    repo.limpar(usuario)


def resumo_tempo(repo, usuario, agora, dados=None):
    visualizacoes = repo.visualizacoes(usuario)
    limite = preferencia_efetiva(repo, dados, usuario).limite_diario
    semana = uso_semanal(visualizacoes, agora)
    hoje = semana[-1]["minutes"]
    return {
        "todayMinutes": hoje,
        "weekUsage": semana,
        "averageMinutes": round(sum(d["minutes"] for d in semana) / 7),
        # Selo: só dias com uso e abaixo do limite (dia sem uso não conta).
        "balancedDays": sum(1 for d in semana if 0 < d["minutes"] < limite),
        "dailyLimit": limite,
        **estado_limite(hoje, limite),
    }


# --- objetivo do usuário (F6) ---
# Categorias que cada objetivo favorece; ``foco`` favorece vídeos curtos e um limite menor.
CATEGORIAS_DO_OBJETIVO = {"aprender": {"tips", "technology", "curiosities"},
                          "entreter": {"humor", "cute", "sports"}, "foco": set()}
CURTO_SEGUNDOS = 60
LIMITE_FOCO = 30


def objetivo_do_usuario(dados, usuario):
    if dados is None:
        return None
    perfil = dados.obter(USUARIO_PUBLICO, usuario)
    return (perfil or {}).get("objetivo")


def preferencia_efetiva(repo, dados, usuario):
    """Sem preferência salva, ``foco`` começa com 30 min de limite diário."""
    pref = repo.preferencia(usuario)
    if not pref.salva and objetivo_do_usuario(dados, usuario) == "foco":
        return replace(pref, limite_diario=LIMITE_FOCO)
    return pref


def atualizar_preferencias(repo, usuario, limite_diario, lembretes):
    if limite_diario not in OPCOES_LIMITE:
        raise ValueError("limite fora das opções")
    if set(lembretes) != set(LEMBRETES):
        raise ValueError("lembretes inválidos")
    pref = PreferenciaTempo(limite_diario, dict(lembretes))
    repo.salvar_preferencia(usuario, pref)
    return pref


# --- preferências por categoria ---
# Categoria e duração vêm de video_publico (banco compartilhado), lidas pelo cliente do Histórico.

def peso_visualizacao(segundos, duracao):
    """clicado (<10% da duração) = 1, parcial (10–89%) = 2, assistido (>=90%) = 3."""
    fracao = segundos / duracao if duracao > 0 else 0
    if fracao >= 0.9:
        return 3
    if fracao >= 0.1:
        return 2
    return 1


def _pontos(visualizacoes, videos):
    # O peso vale por vídeo: soma os segundos dos vários dias antes de pesar.
    por_video = {}
    for v in visualizacoes:
        por_video[v.find_id] = por_video.get(v.find_id, 0) + v.segundos
    pontos = {}
    for find_id, segundos in por_video.items():
        video = videos.get(find_id)
        if video is not None:
            categoria = video["categoria"]
            pontos[categoria] = pontos.get(categoria, 0) + peso_visualizacao(segundos, video["duracao_segundos"])
    return pontos


def preferencias_categorias(repo, dados, usuario):
    visualizacoes = repo.visualizacoes(usuario)
    ids = sorted({v.find_id for v in visualizacoes})
    videos = {v["video_id"]: v for v in dados.listar(VIDEO_PUBLICO, video_id=ids)} if ids else {}
    pontos = _pontos(visualizacoes, videos)
    return [{"categoria": c, "pontos": p} for c, p in sorted(pontos.items(), key=lambda i: (-i[1], i[0]))]


def recomendados(repo, dados, usuario, limite=10):
    """Vídeos não vistos, das categorias de mais pontos para as de menos. Empate: categorias do
    objetivo do usuário primeiro (``foco``: vídeos de até 60 s), depois o mais recente.
    Sem histórico (partida a frio), decide o objetivo e depois a recência."""
    visualizacoes = repo.visualizacoes(usuario)
    catalogo = {v["video_id"]: v for v in dados.listar(VIDEO_PUBLICO)}
    pontos = _pontos(visualizacoes, catalogo)
    vistos = {v.find_id for v in visualizacoes}
    objetivo = objetivo_do_usuario(dados, usuario)
    do_objetivo = CATEGORIAS_DO_OBJETIVO.get(objetivo, set())
    candidatos = sorted(
        (v for v in catalogo.values() if v["video_id"] not in vistos),
        key=lambda v: (-pontos.get(v["categoria"], 0), v["categoria"] not in do_objetivo,
                       objetivo == "foco" and v["duracao_segundos"] > CURTO_SEGUNDOS,
                       -ler_instante(v["publicado_em"]).timestamp(), v["video_id"]),
    )[:limite]
    autores = {a["usuario_id"]: a for a in dados.listar(
        USUARIO_PUBLICO, usuario_id=sorted({v["autor_id"] for v in candidatos}))} if candidatos else {}
    return [{**v, "autor": autores.get(v["autor_id"], {}), "pontos_categoria": pontos.get(v["categoria"], 0)}
            for v in candidatos]


# --- posição de reprodução (F5) ---

FRACAO_ASSISTIDO = 0.9


class VideoDesconhecido(LookupError):
    """O vídeo não está em video_publico."""


def salvar_posicao(repo, dados, usuario, video_id, segundos, agora):
    """Guarda onde o usuário parou; a partir de 90 % da duração o vídeo conta como visto e a
    posição é apagada (devolve ``None``)."""
    video = dados.obter(VIDEO_PUBLICO, video_id)
    if video is None:
        raise VideoDesconhecido(video_id)
    duracao = video["duracao_segundos"]
    if not 0 <= segundos <= duracao:
        raise ValueError(f"segundos deve estar entre 0 e {duracao}.")
    if segundos >= FRACAO_ASSISTIDO * duracao:
        repo.apagar_posicao(usuario, video_id)
        return None
    repo.salvar_posicao(usuario, video_id, segundos, agora)
    return segundos, agora


# --- consumidor de mensagens ---

def ao_registrar_reproducao(sessao, mensagem, outbox=None):
    """ReproducaoRegistrada (Vídeos): soma à visualização do vídeo no dia, como a rota do front."""
    c = mensagem.conteudo
    assistido_em = int(ler_instante(c["iniciada_em"]).timestamp() * 1000)
    registrar_visualizacao(RepositorioNaSessao(sessao), c["usuario_id"], c["video_id"],
                           int(c["segundos_assistidos"]), assistido_em, outbox)


def ao_remover_usuario(sessao, mensagem):
    """UsuarioRemovido: apaga o histórico e as preferências do usuário."""
    apagar_usuario(sessao, mensagem.conteudo["usuario_id"])
