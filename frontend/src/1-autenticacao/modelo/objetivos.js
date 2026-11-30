// Objetivo do usuário na plataforma (F6): identificador de negócio pelo benefício que ele quer.
// Valores do Backend; textos ?? verify com o grupo.
export const OBJETIVOS = [
  { valor: 'aprender', label: 'Learn something quick — tips, tech and curiosities', rotulo: 'Aprender algo rápido — dicas, tecnologia e curiosidades' },
  { valor: 'entreter', label: 'Have fun — humor, cute pets and sports', rotulo: 'Me divertir — humor, fofura e esportes' },
  { valor: 'foco', label: 'Watch less, with control — short videos and a 30-min daily limit', rotulo: 'Ver pouco e com controle — vídeos curtos e limite de 30 min por dia' },
]

export const ehObjetivo = (valor) => OBJETIVOS.some((o) => o.valor === valor)
