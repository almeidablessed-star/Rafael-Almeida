/**
 * Videos curtos de tutorial (sem som, com legenda), servidos de public/tutoriais.
 * So carregam quando a pessoa toca para ver. Abertos pelo guia do primeiro
 * acesso (TourPrimeirosPassos) e pelo botao Ajuda (GlossaryModal).
 *
 * Os videos sao gravados por roteiro automatico fora do repo (harness de telas,
 * pasta tutoriais/): quando uma tela mudar, regrave e troque o arquivo aqui.
 */
export interface Tutorial {
  id: 'produtos' | 'compra' | 'estoque' | 'ficha' | 'pedido';
  titulo: string;
  src: string;
  segundos: number;
}

export const TUTORIAIS: Tutorial[] = [
  { id: 'produtos', titulo: 'Cadastrando seus produtos', src: '/tutoriais/tutorial-1-produtos.mp4', segundos: 46 },
  { id: 'compra', titulo: 'Lançando uma compra', src: '/tutoriais/tutorial-2-compra.mp4', segundos: 31 },
  { id: 'estoque', titulo: 'Acompanhando o estoque', src: '/tutoriais/tutorial-3-estoque.mp4', segundos: 24 },
  { id: 'ficha', titulo: 'Criando a ficha do bolo', src: '/tutoriais/tutorial-4-ficha.mp4', segundos: 52 },
  { id: 'pedido', titulo: 'Lançando o pedido', src: '/tutoriais/tutorial-5-pedido.mp4', segundos: 34 },
];

export const tutoriaisPorId = (ids: Tutorial['id'][]) =>
  ids.map((id) => TUTORIAIS.find((t) => t.id === id)).filter((t): t is Tutorial => !!t);
