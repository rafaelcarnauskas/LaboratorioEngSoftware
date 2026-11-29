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
    """Texto de ``postedAt`` (``"1 hour ago"``), o mesmo formato do catálogo antigo."""
    if instante is None:
        return ""
    segundos = max(int((agora - instante).total_seconds()), 0)
    for unidade, tamanho in (("day", 86400), ("hour", 3600), ("minute", 60)):
        quantidade = segundos // tamanho
        if quantidade:
            return f"{quantidade} {unidade}{'s' if quantidade > 1 else ''} ago"
    return "just now"


def obter_relogio() -> datetime:
    """Dependência FastAPI que entrega o instante atual (UTC) a cada requisição."""
    return agora_utc()
