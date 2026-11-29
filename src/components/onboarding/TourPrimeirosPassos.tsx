import React, { useEffect, useLayoutEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { TabType } from '../../types';
import { Tutorial, tutoriaisPorId } from '../../utils/tutoriais';
import { VideoTutorial } from '../VideoTutorial';

interface PassoTour {
  tab: TabType;
  texto: React.ReactNode;
  /** So o passo Produtos usa: pede pro ProdutosModule abrir direto no filtro Compras (ver `abaInicial` em ProdutosModule.tsx), em vez do default "Todos os Produtos". */
  abaProdutos?: 'compras';
  /**
   * `data-tour-id` de uma parte da tela para acender, em vez do botao do menu
   * (ex.: as abas de Fichas, o botao Lancar Pedido). Se nao estiver visivel
   * nesse tamanho de tela, o guia acende o botao do menu da aba.
   */
  alvo?: string;
  /** Videos curtos opcionais (utils/tutoriais.ts); so carregam se a pessoa tocar em "Ver". */
  videos?: Tutorial['id'][];
}

const PASSOS: PassoTour[] = [
  {
    tab: 'produtos',
    videos: ['produtos', 'compra', 'estoque'],
    texto: (
      <>
        Aqui ficam seus ingredientes e embalagens.
        <span style={{ display: 'block', marginTop: 8 }}>
          Comprou agora? Lance em <b style={{ fontWeight: 800 }}>Compras</b>: o dinheiro sai do cofrinho e o estoque sobe sozinho.
        </span>
        <span style={{ display: 'block', marginTop: 8 }}>
          Já tem em casa? Cadastre em <b style={{ fontWeight: 800 }}>Todos os Produtos</b> e diga quanto tem guardado.
        </span>
      </>
    ),
  },
  {
    tab: 'fichas',
    videos: ['ficha'],
    texto: 'Aqui você monta a receita de cada bolo com os ingredientes que cadastrou. O app soma o custo e sugere o preço de venda.',
  },
  {
    tab: 'fichas',
    alvo: 'fichas-abas',
    texto: 'Vende bolo montado pela cliente? Cadastre massas, recheios e coberturas em abas separadas e monte o bolo na hora do pedido, com o preço somado sozinho.',
  },
  {
    tab: 'pedidos',
    texto: 'Seus pedidos ficam aqui pela data de entrega. Quando receber, marque como pago. Se ela pagou sinal, o app mostra quanto falta.',
  },
  {
    tab: 'dashboard',
    alvo: 'lancar-pedido',
    videos: ['pedido'],
    texto: 'Fechou com a cliente? Toque aqui: escolha a ficha ou monte o bolo, a data de entrega e a forma de pagamento.',
  },
  {
    tab: 'dashboard',
    texto: 'Aqui você vê quanto entrou na semana, quanto falta para a sua meta e como cada venda se divide nos cofrinhos.',
  },
];

interface Retangulo {
  top: number;
  left: number;
  width: number;
  height: number;
  /** O alvo esta no menu lateral do computador (MenuLateral), e nao no menu de baixo. */
  lateral: boolean;
  /** O alvo e uma parte da tela (`alvo` do passo), e nao um botao de menu. */
  conteudo: boolean;
}

interface TourPrimeirosPassosProps {
  /** Navega a aba real do app para o passo atual, para a pessoa ver a tela de verdade atras do balao. */
  onNavigateToTab: (tab: TabType) => void;
  /** Chamado junto com a navegacao quando o passo atual pede um filtro especifico dentro de Produtos (ver `abaProdutos` em PassoTour). */
  onSolicitarAbaProdutos?: (aba: 'compras') => void;
  /** Chamado ao concluir o ultimo passo OU ao pular a qualquer momento. Deve marcar como visto e fechar o tour. */
  onFinish: () => void;
}

/**
 * Tour guiado de 6 passos, na ordem pedagogica Produtos -> Fichas -> abas de
 * Fichas (Montar bolo) -> Pedidos -> botao Lancar Pedido -> Inicio. Os passos
 * com `alvo` acendem uma parte da tela; os outros, o botao do menu. O passo Produtos abre em "Todos os Produtos" e explica os
 * dois caminhos: quem comprou agora lanca em Compras (o dinheiro sai do
 * cofrinho e o estoque sobe), quem ja tem em casa cadastra o produto com
 * "Quanto voce ja tem guardado" (estoque sem tirar dinheiro). Antes ele abria
 * direto em Compras e quem ja tinha ingrediente em casa lancava uma compra que
 * nao aconteceu. `abaProdutos` continua disponivel para um passo que precise
 * abrir um filtro especifico. Sem lib externa: o "spotlight" e so um box-shadow
 * gigante no recorte do icone, e o balao usa os mesmos tokens de cor/fonte
 * do resto do app.
 */
export const TourPrimeirosPassos: React.FC<TourPrimeirosPassosProps> = ({ onNavigateToTab, onSolicitarAbaProdutos, onFinish }) => {
  const [passoAtual, setPassoAtual] = useState(0);
  const [rect, setRect] = useState<Retangulo | null>(null);
  const [videoAberto, setVideoAberto] = useState(false);

  const passo = PASSOS[passoAtual];
  const videosDoPasso = tutoriaisPorId(passo.videos ?? []);
  const ultimoPasso = passoAtual === PASSOS.length - 1;

  useEffect(() => {
    onNavigateToTab(passo.tab);
    if (passo.abaProdutos) onSolicitarAbaProdutos?.(passo.abaProdutos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passoAtual]);

  useLayoutEffect(() => {
    // O mesmo data-tour-id pode existir em mais de um lugar (versao celular e
    // computador montadas juntas); vale o primeiro que esta visivel.
    const visivel = (id: string) =>
      Array.from(document.querySelectorAll(`[data-tour-id="${id}"]`)).find((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });

    let raf = 0;
    let tentativas = 0;
    let rolou = false;
    const medir = () => {
      // A parte da tela so existe depois que a aba nova renderiza: tenta por
      // alguns frames antes de cair no botao do menu.
      const daTela = passo.alvo ? visivel(passo.alvo) : undefined;
      if (passo.alvo && !daTela && tentativas++ < 20) {
        raf = requestAnimationFrame(medir);
        return;
      }
      const alvo = daTela || visivel(passo.tab);
      if (!alvo) return;
      if (daTela && !rolou) {
        rolou = true;
        daTela.scrollIntoView({ block: 'center' });
      }
      // data-tour-recorte="filhos": acende so o que esta dentro (ex.: a fileira
      // de abas tem folga interna para a sombra, que sobraria na luz).
      let r: { top: number; left: number; width: number; height: number } = alvo.getBoundingClientRect();
      if ((alvo as HTMLElement).dataset.tourRecorte === 'filhos') {
        const filhos = Array.from(alvo.children).map((c) => c.getBoundingClientRect()).filter((c) => c.width > 0 && c.height > 0);
        if (filhos.length) {
          const top = Math.min(...filhos.map((c) => c.top));
          const left = Math.max(Math.min(...filhos.map((c) => c.left)), 4);
          const right = Math.min(Math.max(...filhos.map((c) => c.right)), window.innerWidth - 4);
          const bottom = Math.max(...filhos.map((c) => c.bottom));
          r = { top, left, width: right - left, height: bottom - top };
        }
      }
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height, lateral: !!alvo.closest('.menu-lateral'), conteudo: !!daTela && !daTela.closest('.menu-lateral') });
    };

    // Um frame de folga para o navegador aplicar o novo activeTab antes de medir.
    raf = requestAnimationFrame(medir);
    window.addEventListener('resize', medir);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', medir);
    };
  }, [passoAtual]);

  if (!rect) return null;

  const centroX = rect.left + rect.width / 2;
  const larguraBalao = 300;
  const margem = 16;
  // No celular o balao fica acima do menu de baixo, centrado no icone. No
  // computador o menu e lateral: o balao vai a direita do item, na altura dele.
  // Parte da tela: o balao vai embaixo dela se couber, senao em cima.
  const cabeEmbaixo = rect.top + rect.height + 14 + 230 < window.innerHeight - 96;
  const posicaoBalao: React.CSSProperties = rect.conteudo
    ? {
        left: Math.min(
          Math.max(centroX - larguraBalao / 2, margem),
          window.innerWidth - larguraBalao - margem
        ),
        ...(cabeEmbaixo
          ? { top: rect.top + rect.height + 14 }
          : { bottom: window.innerHeight - rect.top + 14 }),
      }
    : rect.lateral
    ? {
        left: rect.left + rect.width + 18,
        top: Math.min(Math.max(rect.top - 8, margem), window.innerHeight - 200),
      }
    : {
        left: Math.min(
          Math.max(centroX - larguraBalao / 2, margem),
          window.innerWidth - larguraBalao - margem
        ),
        bottom: 110,
      };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 10000 }}>
      {/* Bloqueia cliques no resto da tela; a navegacao e so pelos botoes do tour. */}
      <div style={{ position: 'absolute', inset: 0 }} />

      <AnimatePresence mode="wait">
        <motion.div
          key={`spot-${passoAtual}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          style={{
            position: 'fixed',
            top: rect.top - 6,
            left: rect.left - 6,
            width: rect.width + 12,
            height: rect.height + 12,
            borderRadius: 16,
            boxShadow: '0 0 0 9999px rgba(26, 12, 36, 0.62)',
            pointerEvents: 'none',
          }}
        />
      </AnimatePresence>

      <AnimatePresence mode="wait">
        <motion.div
          key={`card-${passoAtual}`}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          transition={{ duration: 0.25 }}
          style={{
            position: 'fixed',
            ...posicaoBalao,
            width: larguraBalao,
            maxWidth: `calc(var(--app-bleed) - ${margem * 2}px)`,
            background: '#FFFFFF',
            borderRadius: 18,
            padding: '16px 18px',
            boxShadow: '0 12px 28px rgba(58, 35, 80, 0.35)',
            fontFamily: "'Manrope', sans-serif",
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#A096A6', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
              Passo {passoAtual + 1} de {PASSOS.length}
            </span>
            <button
              onClick={onFinish}
              style={{
                background: 'none',
                border: 'none',
                padding: '2px 6px',
                fontSize: 12,
                fontWeight: 700,
                color: '#C4626F',
                cursor: 'pointer',
              }}
            >
              Pular
            </button>
          </div>

          <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: '#3A2350', lineHeight: 1.45 }}>
            {passo.texto}
          </p>

          {videosDoPasso.length > 0 && (
            <button
              type="button"
              onClick={() => setVideoAberto(true)}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 12, padding: '7px 12px 7px 8px',
                background: '#F3E9F3', border: 'none', borderRadius: 999, cursor: 'pointer',
                fontFamily: 'inherit', fontSize: 12.5, fontWeight: 800, color: '#6E3F72',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, borderRadius: '50%', background: '#3A2350' }}>
                <svg width="9" height="10" viewBox="0 0 9 10" aria-hidden="true"><path d="M1 1l7 4-7 4z" fill="#F5B9C6" /></svg>
              </span>
              {videosDoPasso.length > 1 ? `Ver ${videosDoPasso.length} vídeos curtos` : `Ver em ${videosDoPasso[0].segundos} segundos`}
            </button>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
            <button
              onClick={() => (ultimoPasso ? onFinish() : setPassoAtual((p) => p + 1))}
              style={{
                background: '#3A2350',
                color: '#F5B9C6',
                border: 'none',
                borderRadius: 12,
                padding: '10px 18px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {ultimoPasso ? 'Concluir' : 'Próximo'}
            </button>
          </div>
        </motion.div>
      </AnimatePresence>

      {videoAberto && <VideoTutorial videos={videosDoPasso} onClose={() => setVideoAberto(false)} />}
    </div>
  );
};
