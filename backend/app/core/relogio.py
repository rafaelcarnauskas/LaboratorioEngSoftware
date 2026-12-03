"""Relógio do Backend: fonte única do instante atual, em UTC.

Os serviços recebem ``agora`` como parâmetro. Nos endpoints, esse valor vem da
dependência :func:`obter_relogio`, que os testes sobrescrevem com
``app.dependency_overrides[obter_relogio]`` para controlar expirações sem ``sleep``.
"""

from datetime import datetime, timezone


def agora_utc() -> datetime:
    """Devolve o instante atual como ``datetime`` com fuso UTC."""
    return datetime.now(timezone.utc)


def tempo_relativo(instante: datetime | None, agora: datetime) -> str:
    """Texto de ``postedAt`` em português: ``"há 1 hora"``, ``"há 3 dias"``, ``"agora mesmo"``."""
    if instante is None:
        return ""
    segundos = max(int((agora - instante).total_seconds()), 0)
    for singular, plural, tamanho in (("dia", "dias", 86400), ("hora", "horas", 3600), ("minuto", "minutos", 60)):
        quantidade = segundos // tamanho
        if quantidade:
            return f"há {quantidade} {singular if quantidade == 1 else plural}"
    return "agora mesmo"


def obter_relogio() -> datetime:
    """Dependência FastAPI que entrega o instante atual (UTC) a cada requisição."""
    return agora_utc()
