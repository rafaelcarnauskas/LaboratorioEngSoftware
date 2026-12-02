"""Envio por SMTP, só quando ``CHOOSEN_SMTP_HOST`` (ou ``SMTP_HOST``) está configurado."""

import logging
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage

logger = logging.getLogger("choosen.cobranca")


@dataclass(frozen=True)
class Correio:
    host: str | None = None
    port: int = 587
    usuario: str | None = None
    senha: str | None = None
    remetente: str = "cobranca@choosen.dev"

    def enviar(self, para: str, assunto: str, html: str) -> bool:
        """True se o SMTP aceitou; sem host ou com falha, False (o e-mail fica na caixa de saída)."""
        if not self.host:
            return False
        mensagem = EmailMessage()
        mensagem["From"], mensagem["To"], mensagem["Subject"] = self.remetente, para, assunto
        mensagem.set_content("Abra este e-mail num leitor com HTML.")
        mensagem.add_alternative(html, subtype="html")
        try:
            with smtplib.SMTP(self.host, self.port, timeout=10) as smtp:
                if self.usuario:
                    smtp.starttls()
                    smtp.login(self.usuario, self.senha or "")
                smtp.send_message(mensagem)
        except (OSError, smtplib.SMTPException) as erro:
            logger.warning("SMTP falhou (%s); e-mail fica só na caixa de saída.", type(erro).__name__)
            return False
        return True
