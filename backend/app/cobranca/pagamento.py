"""Boleto e PIX simulados (sem banco nem gateway): só os formatos e dígitos verificadores."""

import io
from datetime import date

import segno

BANCO_FICTICIO = "999"
MOEDA_REAL = "9"
_BASE_FATOR = date(1997, 10, 7)
CHAVE_PIX = "cobranca@choosen.dev"  # fictícia
NOME_RECEBEDOR = "CHOOSEN"
CIDADE_RECEBEDOR = "SAO PAULO"


# --- boleto (FEBRABAN) ---------------------------------------------------------------

def dv_modulo_10(numero: str) -> int:
    soma = 0
    for i, d in enumerate(reversed(numero)):
        p = int(d) * (2 if i % 2 == 0 else 1)
        soma += p // 10 + p % 10
    return (10 - soma % 10) % 10


def dv_modulo_11(numero: str) -> int:
    """DV geral do código de barras: pesos 2..9 da direita; 0, 10 ou 11 viram 1."""
    soma = sum(int(d) * (2 + i % 8) for i, d in enumerate(reversed(numero)))
    dv = 11 - soma % 11
    return 1 if dv in (0, 10, 11) else dv


def fator_vencimento(vencimento: date) -> str:
    dias = (vencimento - _BASE_FATOR).days
    if dias > 9999:  # o fator recomeça em 1000 depois de 9999 (fev/2025)
        dias = (dias - 1000) % 9000 + 1000
    return f"{dias:04d}"


def codigo_de_barras(banco: str, moeda: str, fator: str, valor_centavos: int, campo_livre: str) -> str:
    sem_dv = f"{banco}{moeda}{fator}{valor_centavos:010d}{campo_livre}"
    return f"{sem_dv[:4]}{dv_modulo_11(sem_dv)}{sem_dv[4:]}"


def linha_digitavel(codigo: str) -> str:
    """Linha de 47 dígitos a partir do código de barras de 44."""
    livre = codigo[19:]
    c1 = codigo[:4] + livre[:5]
    c2 = livre[5:15]
    c3 = livre[15:]
    c1, c2, c3 = (c + str(dv_modulo_10(c)) for c in (c1, c2, c3))
    return f"{c1[:5]}.{c1[5:]} {c2[:5]}.{c2[5:]} {c3[:5]}.{c3[5:]} {codigo[4]} {codigo[5:19]}"


def boleto(fatura_id: str, valor_centavos: int, vencimento: date) -> dict:
    campo_livre = str(int(fatura_id.replace("-", ""), 16))[-25:].zfill(25)
    codigo = codigo_de_barras(BANCO_FICTICIO, MOEDA_REAL, fator_vencimento(vencimento), valor_centavos, campo_livre)
    return {"codigoBarras": codigo, "linhaDigitavel": linha_digitavel(codigo), "vencimento": vencimento.isoformat()}


# --- PIX (BR Code EMV, estático) -------------------------------------------------------

def crc16_ccitt(texto: str) -> str:
    """CRC16-CCITT-FALSE (polinômio 0x1021, início 0xFFFF), em 4 hexadecimais maiúsculos."""
    crc = 0xFFFF
    for byte in texto.encode("utf-8"):
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else crc << 1
            crc &= 0xFFFF
    return f"{crc:04X}"


def _campo(id_: str, valor: str) -> str:
    return f"{id_}{len(valor):02d}{valor}"


def payload_pix(chave: str, valor_centavos: int | None, nome: str, cidade: str, txid: str) -> str:
    conta = _campo("00", "br.gov.bcb.pix") + _campo("01", chave)
    corpo = (_campo("00", "01") + _campo("26", conta) + _campo("52", "0000") + _campo("53", "986")
             + (_campo("54", f"{valor_centavos // 100}.{valor_centavos % 100:02d}") if valor_centavos else "")
             + _campo("58", "BR") + _campo("59", nome) + _campo("60", cidade)
             + _campo("62", _campo("05", txid)) + "6304")
    return corpo + crc16_ccitt(corpo)


def pix(fatura_id: str, valor_centavos: int) -> dict:
    txid = fatura_id.replace("-", "")[:25]
    return {"payload": payload_pix(CHAVE_PIX, valor_centavos, NOME_RECEBEDOR, CIDADE_RECEBEDOR, txid)}


def qr_svg(payload: str) -> str:
    saida = io.BytesIO()
    segno.make(payload, error="m").save(saida, kind="svg", scale=4, xmldecl=False)
    return saida.getvalue().decode("utf-8")
