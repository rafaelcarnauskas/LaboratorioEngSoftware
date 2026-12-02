"""Gera clipes sintéticos (ffmpeg) para os testes Selenium: ``<saida>/<video_id>/<q>.mp4``.

Uso (na pasta backend): ``python scripts/gerar_midia.py [--duracao 300] [--qualidades 360,720]
[--saida midia] [--forcar]``. Sem argumentos, gera os 10 ``demo-5min-*`` em 360p e 720p
(~250 MB). A mídia não vai para o git.
"""

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.semear import VIDEOS_DEMO  # noqa: E402

# q → (largura, altura, kbps de vídeo)
QUALIDADES = {"360": (640, 360, 150), "720": (1280, 720, 450)}
KBPS_AUDIO = 32
FPS = 10
FOLGA_MINIMA = 2 * 1024**3
FONTE = Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf")


def _filtro(largura: int, altura: int, arquivo_titulo: Path) -> str:
    texto = f"textfile={arquivo_titulo}:fontcolor=white:fontsize={altura // 14}:box=1:boxcolor=black@0.6"
    if FONTE.exists():
        texto += f":fontfile={FONTE}"
    return f"drawtext={texto}:x=(w-text_w)/2:y=h/8"


def gerar(video_id: str, titulo: str, q: str, duracao: int, destino: Path) -> None:
    largura, altura, kbps = QUALIDADES[q]
    destino.parent.mkdir(parents=True, exist_ok=True)
    temporario = destino.with_suffix(".parcial.mp4")
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as f:
        f.write(f"{titulo} ({q}p)")
        arquivo_titulo = Path(f.name)
    try:
        subprocess.run([
            "ffmpeg", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", f"testsrc2=size={largura}x{altura}:rate={FPS}",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
            "-t", str(duracao), "-vf", _filtro(largura, altura, arquivo_titulo),
            "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            "-b:v", f"{kbps}k", "-maxrate", f"{kbps}k", "-bufsize", f"{2 * kbps}k",
            "-c:a", "aac", "-ac", "1", "-b:a", f"{KBPS_AUDIO}k",
            "-movflags", "+faststart", str(temporario),
        ], check=True)
        temporario.replace(destino)
    finally:
        arquivo_titulo.unlink(missing_ok=True)
        temporario.unlink(missing_ok=True)


def main() -> int:
    args = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    args.add_argument("--duracao", type=int, default=300)
    args.add_argument("--qualidades", default="360,720")
    args.add_argument("--saida", type=Path, default=Path(__file__).resolve().parents[1] / "midia")
    args.add_argument("--forcar", action="store_true", help="regera os arquivos que já existem")
    a = args.parse_args()

    if shutil.which("ffmpeg") is None:
        print("ffmpeg não encontrado.", file=sys.stderr)
        return 1
    qualidades = [q.strip() for q in a.qualidades.split(",") if q.strip()]
    if not qualidades or any(q not in QUALIDADES for q in qualidades):
        print(f"--qualidades aceita: {', '.join(QUALIDADES)}.", file=sys.stderr)
        return 2
    videos = [v for v in VIDEOS_DEMO if v.id.startswith("demo-5min-")]
    pendentes = [(v, q, a.saida / v.id / f"{q}.mp4") for v in videos for q in qualidades]
    pendentes = [p for p in pendentes if a.forcar or not p[2].exists()]

    estimativa = sum((QUALIDADES[q][2] + KBPS_AUDIO) * 1000 / 8 * a.duracao for _, q, _ in pendentes)
    a.saida.mkdir(parents=True, exist_ok=True)
    livre = shutil.disk_usage(a.saida).free
    if livre - estimativa < FOLGA_MINIMA:
        print(f"Espaço insuficiente: {livre / 1024**3:.1f} GB livres, ~{estimativa / 1024**3:.2f} GB "
              f"necessários e {FOLGA_MINIMA // 1024**3} GB de folga.", file=sys.stderr)
        return 3

    for numero, (v, q, destino) in enumerate(pendentes, start=1):
        print(f"[{numero}/{len(pendentes)}] {v.id} {q}p")
        gerar(v.id, v.titulo, q, a.duracao, destino)
    print(f"Pronto: {len(pendentes)} arquivo(s) em {a.saida}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
