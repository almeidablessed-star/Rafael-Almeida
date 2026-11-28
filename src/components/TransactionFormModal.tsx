import React, { useState, useEffect, useRef } from 'react';
import { mensagemDeErro } from '../utils/mensagemDeErro';
import { situacaoPagamento } from '../utils/situacaoPagamento';
import { createPortal } from 'react-dom';
import { avisar, perguntar } from './AvisoApp';
import { useVoltarFecha } from '../hooks/useVoltarFecha';
import {
  Transaction,
  TransactionType,
  PaymentMethod,
  LaborPeriod,
  CostCategory,
  BakeryPreset,
  Customer,
  FichaTecnica,
} from '../types';
import { useCustomers } from '../context/CustomersContext';
import { useTransacoes } from '../context/TransacoesContext';
import { useCurrency } from '../context/CurrencyContext';
import { QuotePdfModal } from './QuotePdfModal';
import { FieldValidationError } from './FieldValidationError';
import {
  INGREDIENT_PRESETS,
  LABOR_PRESETS,
  COST_PRESETS,
} from '../data/presetData';
import { getTodayIso, getTransactionTypeDetails, parseNumeroDigitado } from '../utils/formatters';
import { buildFichaItems, normalizeName } from '../utils/fichaMatcher';
import { capitalizeFirstLetter } from '../utils/textCase';
import { calculateProportionalBreakdown, derivarProporcoes, parseSaleDetail } from '../utils/financialEngine';
import { CaixaDeProduto } from './CaixaDeProduto';
import { MontarBoloItem } from './MontarBoloItem';
import { useCategoriasFichas } from '../hooks/useCategoriasFichas';
import { categoriasDeMontagem } from '../utils/categoriasFichas';
import {
  BOLO_MONTADO,
  MontagemState,
  calcularMontagem,
  nomeDoBoloMontado,
  passosDaMontagem,
  tamanhosDaMontagem,
} from '../utils/boloMontado';
import {
  X,
  Plus,
  Minus,
  Check,
  Sparkles,
  Trash2,
  ShoppingBag,
  DollarSign,
  Info,
  Printer,
  Phone,
  Calendar,
  MapPin,
  FileText,
  Clock,
  Upload,
  Camera,
  Image as ImageIcon,
  Users,
  Pencil,
  Cake,
  Layers,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { compressImageFile } from '../utils/imageCompression';
import CampoData from './CampoData';
import { exemplosContato } from '../utils/exemplosContato';

const NOVO_REGISTRO_REDESIGN_HABILITADO = true;

export interface OrderItemState {
  id: string;
  productName: string;
  /**
   * Qual TamanhoOpcao da ficha foi escolhido. Vazio = nenhum.
   *
   * Substituiu o campo `slices`, que guardava o NUMERO DE FATIAS e era usado
   * para reencontrar o tamanho na ficha. Nao funcionava: `TamanhoOpcao.quantidade`
   * e opcional e esta indefinida em todas as fichas cadastradas, entao o
   * casamento por fatias nunca acertava. O resultado era o pedido usar sempre
   * `tamanhos[0]` — a confeiteira escolhia "30 fatias" e o sistema cobrava e
   * custeava pelo primeiro tamanho da lista.
   *
   * O `id` do tamanho sempre existe e nao muda, entao e por ele que se casa.
   */
  selectedTamanhoId: string;
  quantity: number;
  customDescription?: string;
  customUnitValue?: string;
  /**
   * Valor a MAIS, por unidade, em cima do preco do tamanho da ficha (o bolo
   * montado do jeito da cliente: morango, Nutella...). So soma — nunca desconta
   * — e entra inteiro como reposicao. Ver getItemBreakdown.
   */
  acrescimo?: string;
  /**
   * Bolo montado pela cliente (tamanho + massa + recheios + extras, cada parte
   * uma ficha). Presente = o item e um bolo montado e `productName` vale
   * BOLO_MONTADO. Ver utils/boloMontado.ts.
   */
  montagem?: MontagemState;
}

/**
 * Item novo, SEM produto escolhido.
 *
 * Antes nascia com `productName: 'Bolo Maria'` — um nome de exemplo de uma fase
 * antiga, que nao existe em catalogo nenhum. Como o <select> recebia esse valor
 * inexistente, o navegador exibia a primeira opcao real da lista enquanto o
 * estado continuava com "Bolo Maria". A tela mostrava um bolo escolhido, o
 * estado nao tinha nenhum, e o pedido saia com subtotal R$ 0,00 se a
 * confeiteira apenas ajustasse a quantidade e salvasse.
 *
 * Nascer vazio, com um placeholder explicito no <select>, faz a tela dizer a
 * verdade: enquanto nada foi escolhido, nada aparece escolhido.
 */
export const criarItemVazio = (id: string): OrderItemState => ({
  id,
  productName: '',
  selectedTamanhoId: '',
  quantity: 1,
});

export interface AddonItemState {
  id: string;
  description: string;
  value: string;
  hasCost?: boolean;
  costValue?: string;
}

interface TransactionFormModalProps {
  isOpen: boolean;
  initialType: TransactionType;
  editingTransaction?: Transaction | null;
  prefilledDate?: string | null;
  fichas: FichaTecnica[]; // Fichas já carregadas do contexto App
  onClose: () => void;
  /**
   * Devolve se gravou. A janela so fecha com `true`: antes fechava sem esperar,
   * e um lancamento recusado pelo banco levava embora tudo o que foi digitado.
   */
  onSave: (tx: Omit<Transaction, 'id' | 'createdAt'>, editingId?: string) => Promise<boolean>;
}

export const TransactionFormModal: React.FC<TransactionFormModalProps> = ({
  isOpen,
  initialType,
  editingTransaction,
  prefilledDate,
  fichas,
  onClose,
  onSave,
}) => {
  // Clientes vem do Supabase (tabela `clientes`), a mesma fonte que a aba
  // Clientes grava via useCustomers.
  const { customers: storedCustomers, fetchCustomerPhoto } = useCustomers();
  const { fetchTransacaoFotos } = useTransacoes();
  const { formatCurrency: formatMoney, symbol: currencySymbol, currency } = useCurrency();
  const exemplos = exemplosContato(currency);

  const [type, setType] = useState<TransactionType>(initialType);
  const [isSaving, setIsSaving] = useState(false);
  const [showSuccessToast, setShowSuccessToast] = useState(false);

  // Formulario de "Lancar Novo Pedido" em 3 passos (Cliente/Produtos/
  // Pagamento) — ver "Pedido - Novo.dc.html". So se aplica quando
  // type === 'venda'; os demais tipos (compra/custo/mao de obra) continuam
  // no formulario de sempre.
  const [pedidoFormStep, setPedidoFormStep] = useState<1 | 2 | 3>(1);
  const pedidoFormRef = useRef<HTMLFormElement>(null);
  /** Id do campo obrigatorio vazio, pra mostrar o card de erro custom no lugar do balao nativo do navegador. */
  const [invalidFieldId, setInvalidFieldId] = useState<string | null>(null);

  // Sempre que o modal abre para um pedido novo, comeca no Passo 1 — do
  // contrario reabrir apos fechar no Passo 3 deixaria o passo anterior
  // grudado, como quase aconteceu com o formulario de Ficha Tecnica.
  useEffect(() => {
    if (isOpen) {
      setPedidoFormStep(1);
      setInvalidFieldId(null);
      mexeuNoFormularioRef.current = false;
    }
  }, [isOpen]);

  /**
   * Tocar fora ou no X perto de um campo e facil sem querer: quem ja preencheu
   * algo decide antes de perder. Vale qualquer digitacao ou botao dentro do
   * formulario. "Cancelar" continua saindo direto, porque ali a intencao e clara.
   */
  const mexeuNoFormularioRef = useRef(false);
  const marcarQueMexeu = () => {
    mexeuNoFormularioRef.current = true;
  };
  const tentarFechar = async () => {
    if (
      mexeuNoFormularioRef.current &&
      !(await perguntar('O que você preencheu aqui ainda não foi salvo.', {
        titulo: 'Sair sem salvar?',
        confirmar: 'Sair sem salvar',
        cancelar: 'Continuar editando',
        perigo: true,
      }))
    ) {
      return;
    }
    onClose();
  };

  useVoltarFecha(isOpen, tentarFechar);

  /**
   * Guarda de duplo-clique no botao primario do rodape.
   *
   * "Continuar" (Passo 2) e "Confirmar e gravar" (Passo 3) ocupam a MESMA
   * posicao na tela — um clique duplo/toque duplo rapido (o segundo chegando
   * uns 100-300ms depois do primeiro, bem dentro do intervalo normal de um
   * duplo-clique humano) faz o primeiro clique avancar de passo e o SEGUNDO
   * cair em cima do botao que acabou de trocar de lugar por baixo do dedo,
   * submetendo o pedido com os campos do Passo 3 ainda no valor padrao —
   * bug real que gravou pedidos reais com status/forma de pagamento nunca
   * escolhidos pela usuaria. Qualquer clique no botao primario dentro deste
   * intervalo apos uma troca de passo e ignorado.
   *
   * Causa RAIZ separada, achada em 2026-09-14: os dois botoes (Continuar
   * type="button" e Confirmar type="submit") ficavam num ternario SEM `key`,
   * na mesma posicao da arvore. Sem `key` distinta, o React reaproveita o
   * MESMO no DOM em vez de desmontar/remontar, so mutando `type`/onClick/
   * texto. Clique e "evento discreto" no React 18 (atualizacao de estado
   * aplicada de forma sincrona dentro do proprio despacho do clique) — a
   * troca de type="button" para type="submit" acontecia ENQUANTO o clique
   * original ainda estava sendo processado pelo navegador, que aplicava a
   * acao padrao do botao com base no `type` JA MUTADO, submetendo o
   * formulario sem nenhum segundo clique. Corrigido com `key` distinta em
   * cada ramo (forca remontagem de verdade). Esta guarda de 400ms continua
   * valendo como segunda camada, para o caso do duplo-clique humano genuino.
   */
  const pedidoLastStepChangeRef = useRef<number>(0);
  useEffect(() => {
    pedidoLastStepChangeRef.current = performance.now();
  }, [pedidoFormStep]);
  const pedidoStepChangeIsFresh = () => performance.now() - pedidoLastStepChangeRef.current < 400;

  // Sales Order State (when type === 'venda')
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  /**
   * As duas fotos usam `undefined` e `''` com sentidos diferentes, e a
   * diferenca e o que impede a foto de ser apagada sem ninguem pedir:
   *
   * - `undefined` = ainda nao se sabe (a lista de pedidos nao traz mais as
   *   fotos; a busca sob demanda pode nao ter voltado). Ao salvar, o campo e
   *   omitido do update e o banco mantem o que ja tem.
   * - `''` = a confeiteira clicou no X para remover. Ao salvar, o campo entra
   *   valendo NULL e a foto e apagada de verdade.
   *
   * Ver `fotoOuOmitida` em TransacoesContext, do outro lado dessa convencao.
   */
  const [customerPhotoUrl, setCustomerPhotoUrl] = useState<string | undefined>(undefined);
  const [eventDate, setEventDate] = useState<string>(() => prefilledDate || getTodayIso());
  const [deliveryTime, setDeliveryTime] = useState<string>('');
  const [deliveryAddress, setDeliveryAddress] = useState<string>('');
  const [observations, setObservations] = useState<string>('');
  const [inspirationImage, setInspirationImage] = useState<string | undefined>(undefined);
  const [showPdfQuoteModal, setShowPdfQuoteModal] = useState<boolean>(false);

  // --- Busca de cliente no proprio campo de nome ---
  const [showCustomerList, setShowCustomerList] = useState(false);
  const [highlightedCustomer, setHighlightedCustomer] = useState(-1);
  const customerBoxRef = useRef<HTMLDivElement>(null);
  const customerListRef = useRef<HTMLUListElement>(null);
  const [hasMoreCustomersBelow, setHasMoreCustomersBelow] = useState(false);

  /**
   * A confeiteira ja definiu a data DESTE pedido — clicando num dia do
   * calendario ou digitando no campo.
   *
   * Existe porque escolher a cliente sobrescrevia a data escolhida: o cadastro
   * da cliente guarda a data do evento dela (aniversario), e `applyCustomer`
   * copiava esse dia por cima, calado. Todo pedido da Maria caia no aniversario
   * da Maria, independentemente do dia marcado para a entrega — e quando a
   * cliente nao tinha data cadastrada, caia em hoje. A data escolhida nunca
   * sobrevivia a escolha da cliente.
   *
   * Com a marca, a data da cliente volta a ser o que sempre deveria ter sido:
   * uma sugestao para o campo ainda intocado, nunca uma sobrescrita.
   */
  const [eventDateTouched, setEventDateTouched] = useState<boolean>(!!prefilledDate);

  // Sincronizar prefilledDate com eventDate quando o formulário abre com data pré-preenchida
  useEffect(() => {
    if (isOpen && prefilledDate) {
      setEventDate(prefilledDate);
      // Clicar num dia do calendario e uma escolha explicita, tanto quanto
      // digitar: a partir daqui nada mais pode sobrescrever.
      setEventDateTouched(true);
    }
  }, [isOpen, prefilledDate]);

  /**
   * Ha item escondido abaixo do corte da caixa?
   *
   * Alimenta o esmaecimento do rodape. A tolerancia de 1px evita que
   * arredondamento de sub-pixel mantenha a faixa acesa quando o scroll ja
   * chegou ao fim — sem ela, o aviso ficaria mentindo em algumas alturas.
   */
  const updateCustomerScrollHint = () => {
    const el = customerListRef.current;
    if (!el) {
      setHasMoreCustomersBelow(false);
      return;
    }
    setHasMoreCustomersBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 1);
  };

  /**
   * Clientes que combinam com o texto digitado.
   *
   * Casa por nome OU telefone, como a busca da aba Clientes, porque e comum
   * lembrar do numero e nao do nome. Acento e caixa sao ignorados: quem digita
   * "jessica" precisa achar "Jéssica".
   *
   * Campo vazio mostra a lista inteira — assim o foco no campo ainda revela
   * quem esta cadastrada, que era o papel do <select> removido.
   */
  const matchingCustomers = React.useMemo(() => {
    const q = normalizeName(customerName);
    if (!q) return storedCustomers;
    return storedCustomers.filter(
      (c) => normalizeName(c.name).includes(q) || (c.phone || '').includes(customerName.trim())
    );
  }, [customerName, storedCustomers]);

  /** Copia os dados da cliente escolhida para o formulario. */
  const applyCustomer = async (found: Customer) => {
    setCustomerName(found.name);
    setCustomerPhone(found.phone || '');
    setCustomerPhotoUrl(found.photoUrl || '');

    // Carregar foto sob demanda se não estiver em memória
    if (!found.photoUrl) {
      const photoUrl = await fetchCustomerPhoto(found.id);
      if (photoUrl) setCustomerPhotoUrl(photoUrl);
    }

    // A data cadastrada da cliente e SUGESTAO para o campo ainda intocado. Se a
    // confeiteira ja escolheu o dia deste pedido, ele manda — ver
    // [[eventDateTouched]]. E se a cliente nao tem data cadastrada, nao ha o que
    // sugerir: o campo fica como esta, em vez de ser jogado para hoje.
    if (!eventDateTouched && found.eventDate) {
      const parts = found.eventDate.split('-');
      if (parts.length === 3) {
        // A data de evento cadastrada costuma ser de um aniversario passado.
        // Trazer o dia/mes para o ano corrente evita sugerir uma data vencida.
        const year = parseInt(parts[0], 10);
        const currentYear = new Date().getFullYear();
        setEventDate(
          year < currentYear ? `${currentYear}-${parts[1]}-${parts[2]}` : found.eventDate
        );
      }
    }

    if (found.address || found.city) {
      setDeliveryAddress(`${found.address || ''}${found.city ? `, ${found.city}` : ''}`);
    }
    if (found.notes) setObservations(found.notes);

    setShowCustomerList(false);
    setHighlightedCustomer(-1);
  };

  const handleCustomerKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showCustomerList || matchingCustomers.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedCustomer((i) => (i + 1) % matchingCustomers.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedCustomer((i) => (i <= 0 ? matchingCustomers.length - 1 : i - 1));
    } else if (e.key === 'Enter' && highlightedCustomer >= 0) {
      // So intercepta o Enter quando ha item destacado; caso contrario o
      // Enter continua fazendo o que fazia no formulario.
      e.preventDefault();
      applyCustomer(matchingCustomers[highlightedCustomer]);
    } else if (e.key === 'Escape') {
      setShowCustomerList(false);
      setHighlightedCustomer(-1);
    }
  };

  // Reavalia o esmaecimento quando a lista abre ou o filtro muda: o conteudo
  // mudou de altura, entao "tem mais abaixo" pode ter virado verdade ou
  // mentira. O requestAnimationFrame e necessario porque neste tick o DOM
  // ainda nao refletiu a lista filtrada — medir agora leria a altura antiga.
  useEffect(() => {
    if (!showCustomerList) {
      setHasMoreCustomersBelow(false);
      return;
    }
    const id = requestAnimationFrame(updateCustomerScrollHint);
    return () => cancelAnimationFrame(id);
  }, [showCustomerList, matchingCustomers]);

  // Mantem o item destacado dentro da area visivel ao navegar com as setas.
  // Com a caixa travada em 4 linhas, a partir do 5o item a selecao sairia do
  // campo de visao e o teclado pareceria nao estar fazendo nada.
  useEffect(() => {
    if (highlightedCustomer < 0) return;
    const item = customerListRef.current?.children[highlightedCustomer] as
      | HTMLElement
      | undefined;
    item?.scrollIntoView({ block: 'nearest' });
  }, [highlightedCustomer]);

  // Fecha a lista ao clicar fora. Sem isto ela ficaria aberta cobrindo os
  // campos seguintes do formulario.
  useEffect(() => {
    if (!showCustomerList) return;
    const onDocClick = (e: MouseEvent) => {
      if (customerBoxRef.current && !customerBoxRef.current.contains(e.target as Node)) {
        setShowCustomerList(false);
        setHighlightedCustomer(-1);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showCustomerList]);

  const [orderItems, setOrderItems] = useState<OrderItemState[]>([criarItemVazio('1')]);
  /** Pedido antigo, gravado antes da lista de itens existir no breakdown. Abre
   * com os itens em branco e bloqueia o salvamento ate a pessoa remonta-los. */
  const [pedidoSemItensDetalhados, setPedidoSemItensDetalhados] = useState(false);
  /** Total que estava gravado no pedido sendo editado, para a trava do centavo. */
  const [totalGravadoDoPedido, setTotalGravadoDoPedido] = useState<number | null>(null);
  /** Pergunta "o total vai mudar" aberta (no layout do app, nao a caixinha do
   * navegador). `handleSubmit` espera a resposta pela promessa guardada no ref. */
  const [mudancaDeTotal, setMudancaDeTotal] = useState<{ de: number; para: number } | null>(null);
  const respostaMudancaDeTotal = useRef<((salvar: boolean) => void) | null>(null);
  const perguntarMudancaDeTotal = (de: number, para: number) =>
    new Promise<boolean>((resolve) => {
      respostaMudancaDeTotal.current = resolve;
      setMudancaDeTotal({ de, para });
    });
  const responderMudancaDeTotal = (salvar: boolean) => {
    respostaMudancaDeTotal.current?.(salvar);
    respostaMudancaDeTotal.current = null;
    setMudancaDeTotal(null);
  };

  // Delivery State
  const [hasDelivery, setHasDelivery] = useState<boolean>(false);
  const [deliveryFeeInput, setDeliveryFeeInput] = useState<string>('');

  // Adicionais State
  const [hasAddons, setHasAddons] = useState<boolean>(false);
  const [addons, setAddons] = useState<AddonItemState[]>([
    { id: '1', description: '', value: '', hasCost: false, costValue: '' },
  ]);

  // Non-sale generic fields (when type !== 'venda')
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState<number>(1);
  const [unitValue, setUnitValue] = useState<string>('');
  const [totalValue, setTotalValue] = useState<string>('');
  const [signalValue, setSignalValue] = useState<string>('');

  // Common fields
  const [date, setDate] = useState<string>(getTodayIso());
  // Forma de pagamento padrao segue a moeda da conta: Zelle so existe nos EUA.
  const pagamentoPadrao: PaymentMethod = currency === 'USD' ? 'zelle' : 'pix';
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(pagamentoPadrao);
  /**
   * Escolha da tela: Pendente (nada entrou), Sinal pago (entrou so o sinal) ou
   * Pago (entrou tudo). No banco vira `status_pagamento` + `valor_sinal`, como
   * sempre: 'sinal' grava 'pago' com o sinal; as outras duas gravam sem sinal.
   * Ver utils/situacaoPagamento.ts.
   */
  // Sem escolha ao abrir um pedido novo: ja vir "Pago" contava como recebido o
  // pedido de quem so passou direto por este campo.
  const [paymentStatus, setPaymentStatus] = useState<'pago' | 'sinal' | 'pendente' | null>(null);
  const statusParaGravar: 'pago' | 'pendente' = paymentStatus === 'pago' || paymentStatus === 'sinal' ? 'pago' : 'pendente';
  const [supplier, setSupplier] = useState('');
  const [laborPeriod, setLaborPeriod] = useState<LaborPeriod>('diaria');
  const [costCategory, setCostCategory] = useState<CostCategory>('fixo');
  const [notes, setNotes] = useState('');

  // Sync state when modal opens or editing transaction changes
  useEffect(() => {
    if (editingTransaction) {
      setType(editingTransaction.type);
      setDate(editingTransaction.date || getTodayIso());
      setPaymentMethod(editingTransaction.paymentMethod || pagamentoPadrao);
      setPaymentStatus(
        editingTransaction.type === 'venda'
          ? situacaoPagamento(editingTransaction)
          : (editingTransaction.paymentStatus || 'pago')
      );
      setSupplier(editingTransaction.supplier || '');
      setLaborPeriod(editingTransaction.laborPeriod || 'diaria');
      setCostCategory(editingTransaction.category || 'fixo');
      setNotes(editingTransaction.notes || '');

      if (editingTransaction.type === 'venda') {
        setCustomerName(editingTransaction.customerName || '');
        setCustomerPhone(editingTransaction.customerPhone || '');
        // Sem `|| ''`: a lista de pedidos nao traz as fotos, e trocar o
        // `undefined` ("nao carregada") por `''` ("removida") faria qualquer
        // edicao de pedido apagar as duas fotos ao salvar.
        setCustomerPhotoUrl(editingTransaction.customerPhotoUrl);
        setEventDate(editingTransaction.eventDate || getTodayIso());
        // Pedido ja lancado tem data decidida: reabrir para editar nao pode
        // deixar a data cadastrada da cliente sobrescreve-la.
        setEventDateTouched(true);
        setDeliveryTime(editingTransaction.deliveryTime || '');
        setDeliveryAddress(editingTransaction.deliveryAddress || '');
        setObservations(editingTransaction.observations || '');
        setInspirationImage(editingTransaction.inspirationImage);
        // O sinal so era preenchido no bloco dos OUTROS tipos de lancamento,
        // logo abaixo — no de venda ele tinha sido esquecido. O campo abria
        // vazio, e vazio significa "pago por inteiro" na hora de salvar: uma
        // edicao inocente (corrigir um endereco) apagava do banco o valor que
        // a cliente ainda devia, e o pedido passava a valer como quitado.
        //
        // Sem o `|| totalValue` que o outro bloco usa: aqui vazio e um estado
        // legitimo (pedido pago de uma vez so nao tem sinal), e preencher com
        // o total faria o caminho inverso — inventar um sinal onde nao havia.
        setSignalValue(
          editingTransaction.signalValue != null ? String(editingTransaction.signalValue).replace('.', ',') : ''
        );
        // A taxa de entrega nao tem coluna propria — vive dentro de
        // `breakdown`/`notes`. parseSaleDetail ja sabe ler dos dois lugares
        // (breakdown pra pedidos novos, regex em notes pra pedidos antigos
        // sem breakdown) e e a MESMA fonte que o Dashboard usa, entao nao
        // duplicamos logica de parsing aqui.
        const deliveryDetail = parseSaleDetail(editingTransaction).delivery;
        if (deliveryDetail > 0) {
          setHasDelivery(true);
          setDeliveryFeeInput(String(deliveryDetail).replace('.', ','));
        } else {
          setHasDelivery(false);
          setDeliveryFeeInput('');
        }
        // CAMINHO NOVO: a lista gravada no `breakdown`, com um item por linha e
        // o valor de cada um. Tudo abaixo disto e o caminho antigo, que
        // adivinhava pelo texto da descricao e so sabia remontar UM item.
        const breakdownGravado = editingTransaction.breakdown as any;
        const itensGravados = breakdownGravado?.itens;
        const adicionaisGravados = breakdownGravado?.adicionaisDetalhados;
        // Pedido salvo entre a correcao dos itens e a dos adicionais: tem a
        // lista de itens, mas os adicionais so existem como total. Se esse
        // total for zero nao ha nada a restaurar e o pedido abre normal; se
        // houver adicional, cai na mesma regra dos pedidos antigos — bloquear,
        // nunca adivinhar pelo texto.
        const adicionaisIrrecuperaveis =
          !Array.isArray(adicionaisGravados) && (Number(breakdownGravado?.adicionais) || 0) > 0;

        if (Array.isArray(itensGravados) && itensGravados.length > 0 && !adicionaisIrrecuperaveis) {
          setPedidoSemItensDetalhados(false);
          if (Array.isArray(adicionaisGravados) && adicionaisGravados.length > 0) {
            setHasAddons(true);
            setAddons(
              adicionaisGravados.map((a: any, i: number) => ({
                id: String(i + 1),
                description: a.nome || '',
                value: String(a.valor ?? 0),
                hasCost: !!a.temCusto,
                costValue: a.temCusto ? String(a.custo ?? 0) : '',
              }))
            );
          } else {
            setHasAddons(false);
            setAddons([{ id: '1', description: '', value: '', hasCost: false, costValue: '' }]);
          }
          setOrderItems(
            itensGravados.map((it: any, i: number) => {
              // Ficha apagada depois do pedido vira item personalizado, com o
              // nome e o valor que ficaram gravados: o item continua na tela e
              // o total do pedido nao muda. Antes ele simplesmente sumia.
              // Bolo montado: volta com as mesmas partes marcadas. Se alguma
              // ficha foi apagada, vira personalizado com nome e valor gravados
              // (mesma regra do item comum logo abaixo).
              if (it.montado && Array.isArray(it.montado.partes)) {
                const partesVivas = it.montado.partes
                  .map((p: any) => fichas.find((f) => String(f.id) === String(p.fichaId)))
                  .filter(Boolean) as FichaTecnica[];
                if (partesVivas.length === it.montado.partes.length && partesVivas.length > 0) {
                  const escolhas: MontagemState['escolhas'] = {};
                  partesVivas.forEach((f) => {
                    escolhas[f.category] = [...(escolhas[f.category] || []), f.id];
                  });
                  return {
                    id: String(i + 1),
                    productName: BOLO_MONTADO,
                    selectedTamanhoId: '',
                    quantity: Number(it.quantidade) || 1,
                    montagem: {
                      tamanho: it.montado.tamanho || '',
                      escolhas,
                      maoDeObra: it.montado.maoDeObraEditada == null ? '' : String(it.montado.maoDeObraEditada).replace('.', ','),
                    },
                  };
                }
                const nomes = (it.montado.partes || []).map((p: any) => p.nome).join(', ');
                return {
                  id: String(i + 1),
                  productName: 'Outro / Personalizado',
                  selectedTamanhoId: '',
                  quantity: Number(it.quantidade) || 1,
                  customDescription: `${it.nome || BOLO_MONTADO}${nomes ? `: ${nomes}` : ''}`,
                  customUnitValue: String(it.valorUnitario ?? 0),
                };
              }
              const ficha = it.personalizado
                ? undefined
                : fichas.find((f) => String(f.id) === String(it.fichaId));
              if (!ficha) {
                return {
                  id: String(i + 1),
                  productName: 'Outro / Personalizado',
                  selectedTamanhoId: '',
                  quantity: Number(it.quantidade) || 1,
                  customDescription: it.nome || 'Item',
                  customUnitValue: String(it.valorUnitario ?? 0),
                };
              }
              return {
                id: String(i + 1),
                productName: ficha.name,
                selectedTamanhoId: it.tamanhoId || ficha.tamanhos?.[0]?.id || '',
                quantity: Number(it.quantidade) || 1,
                acrescimo: Number(it.acrescimo) > 0 ? String(it.acrescimo).replace('.', ',') : '',
              };
            })
          );
          setTotalGravadoDoPedido(Number(editingTransaction.totalValue) || 0);
          return;
        }

        // Pedido gravado antes desta lista existir. Nao adivinhamos pelo texto:
        // era justamente a adivinhacao que apagava itens e mudava o total ao
        // salvar. O formulario abre com os itens em branco e o salvamento fica
        // bloqueado ate a pessoa remontar o pedido — melhor pedir para refazer
        // do que gravar um valor errado em silencio.
        setPedidoSemItensDetalhados(true);
        setTotalGravadoDoPedido(Number(editingTransaction.totalValue) || 0);

        // Look up if existing description matches a ficha name
        const matchedFicha = fichas.find((ficha) =>
          (editingTransaction.description || '').toLowerCase().includes(ficha.name.toLowerCase())
        );

        if (matchedFicha) {
          setOrderItems([
            {
              id: '1',
              productName: matchedFicha.name,
              // Pedido antigo pode nao ter vinculo de tamanho gravado; nesse
              // caso o primeiro tamanho e o palpite honesto, e a confeiteira
              // ve qual esta marcado e pode trocar.
              selectedTamanhoId:
                editingTransaction.fichaItems?.[0]?.selectedTamanhoId ||
                matchedFicha.tamanhos?.[0]?.id ||
                '',
              quantity: editingTransaction.quantity || 1,
            },
          ]);
        } else {
          setOrderItems([
            {
              id: '1',
              productName: 'Outro / Personalizado',
              selectedTamanhoId: '',
              quantity: editingTransaction.quantity || 1,
              customDescription: editingTransaction.description,
              customUnitValue: String(editingTransaction.unitValue || editingTransaction.totalValue || ''),
            },
          ]);
        }
      } else {
        setDescription(editingTransaction.description);
        setQuantity(editingTransaction.quantity || 1);
        setUnitValue(String(editingTransaction.unitValue || 0));
        setTotalValue(String(editingTransaction.totalValue || 0));
        setSignalValue(String(editingTransaction.signalValue || editingTransaction.totalValue || 0).replace('.', ','));
      }
    } else {
      setType(initialType);
      setDate(getTodayIso());
      setPaymentMethod(pagamentoPadrao);
      setPaymentStatus(null);
      setSupplier('');
      setLaborPeriod('diaria');
      setCostCategory(initialType === 'investimento' ? 'investimento' : 'fixo');
      setNotes('');
      setCustomerName('');
      setCustomerPhone('');
      setCustomerPhotoUrl('');
      // Não reseta eventDate se veio de um clique no calendário (prefilledDate)
      if (!prefilledDate) {
        setEventDate(getTodayIso());
      }
      // A marca acompanha a data: um formulario limpo volta a aceitar a
      // sugestao da cliente, mas um aberto pelo calendario ja nasce decidido.
      // Sem isto o estado vazaria de um pedido para o proximo.
      setEventDateTouched(!!prefilledDate);
      setDeliveryTime('');
      setDeliveryAddress('');
      setSignalValue('');
      setObservations('');
      setInspirationImage('');

      // Default sales items
      setOrderItems([criarItemVazio('1')]);
      setPedidoSemItensDetalhados(false);
      setTotalGravadoDoPedido(null);
      setHasDelivery(false);
      setDeliveryFeeInput('');
      setHasAddons(false);
      setAddons([{ id: '1', description: '', value: '', hasCost: false, costValue: '' }]);

      // Default non-sale fields
      setDescription('');
      setQuantity(1);
      setUnitValue('');
      setTotalValue('');
    }
  }, [isOpen, initialType, editingTransaction]);

  /**
   * Carrega as fotos do pedido sob demanda ao abrir uma edicao.
   *
   * A lista nao traz mais `cliente_foto_url` nem `imagem_inspiracao` — ver
   * `COLUNAS_SEM_FOTO` em TransacoesContext. Sem esta busca o formulario abria
   * sem a foto de referencia ja cadastrada, e a confeiteira via como foto
   * perdida.
   */
  useEffect(() => {
    if (!isOpen || !editingTransaction?.id) return;
    if (editingTransaction.type !== 'venda') return;

    let cancelado = false;
    fetchTransacaoFotos(editingTransaction.id).then(({ customerPhotoUrl: retrato, inspirationImage: foto }) => {
      if (cancelado) return;
      // `prev ?? x` e nao `prev || x`: se a confeiteira ja clicou no X e o
      // campo virou `''` ("removida"), a busca nao pode desfazer isso trazendo
      // a foto de volta do banco.
      if (retrato) setCustomerPhotoUrl((prev) => prev ?? retrato);
      if (foto) setInspirationImage((prev) => prev ?? foto);
    });

    return () => {
      cancelado = true;
    };
  }, [isOpen, editingTransaction, fetchTransacaoFotos]);

  // Composicao media do catalogo dela, recalculada quando as fichas mudam.
  // Substituiu percentuais fixos no codigo que somavam 100% — e portanto
  // mostravam lucro zero em todo item avulso. Ver [[derivarProporcoes]].
  //
  // ACIMA do `return null` de proposito: hook depois de retorno condicional
  // deixa de ser chamado quando o modal fecha, e o React quebra a renderizacao
  // inteira com "Rendered more hooks than during the previous render".
  const proporcoesDoCatalogo = React.useMemo(() => derivarProporcoes(fichas), [fichas]);
  // Abas marcadas para o "Montar bolo" (utils/categoriasFichas.ts). Tambem
  // acima do `return null`, pelo mesmo motivo.
  const { config: abasFichas } = useCategoriasFichas();

  if (!isOpen) return null;

  const typeDetails = getTransactionTypeDetails(type);

  // Use fichas técnicas reais cadastradas pela confeiteira, em ordem
  // alfabetica: com dezenas de bolos, a ordem de cadastro obrigava a procurar
  // a lista inteira. `numeric` poe "Bolo 2" antes de "Bolo 10".
  const cakeNamesList = fichas
    .map(f => f.name)
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base', numeric: true }));
  const sweetsNamesList: string[] = [];

  // --- Order Items Logic ---
  const getItemBreakdown = (item: OrderItemState) => {
    if (item.montagem) {
      const conta = calcularMontagem(item.montagem, fichas, parseNumeroDigitado);
      return {
        name: nomeDoBoloMontado(item.montagem.tamanho),
        tamanhoLabel: '',
        conta,
        unitVenda: conta.venda,
        unitReposicao: conta.reposicao,
        unitMaodeobra: conta.maoDeObra,
        unitCusto: conta.custo,
        unitInvestimento: conta.investimento,
        totalVenda: conta.venda * item.quantity,
        totalReposicao: conta.reposicao * item.quantity,
        totalMaodeobra: conta.maoDeObra * item.quantity,
        totalCusto: conta.custo * item.quantity,
        totalInvestimento: conta.investimento * item.quantity,
      };
    }
    if (item.productName === 'Outro / Personalizado') {
      const customVenda = parseNumeroDigitado(item.customUnitValue || '0') || 0;
      // Item avulso nao tem ficha; estimamos pela media real do catalogo dela.
      const prop = calculateProportionalBreakdown(customVenda, undefined, proporcoesDoCatalogo);
      return {
        name: item.customDescription || 'Item Personalizado',
        tamanhoLabel: '',
        unitVenda: customVenda,
        unitReposicao: prop.reposicao,
        unitMaodeobra: prop.maodeobra,
        unitCusto: prop.custos,
        unitInvestimento: prop.investimento,
        totalVenda: customVenda * item.quantity,
        totalReposicao: prop.reposicao * item.quantity,
        totalMaodeobra: prop.maodeobra * item.quantity,
        totalCusto: prop.custos * item.quantity,
        totalInvestimento: prop.investimento * item.quantity,
      };
    }

    // Match by ficha name (normalized)
    const matchingFicha = fichas.find(f => normalizeName(f.name) === normalizeName(item.productName));
    if (matchingFicha && matchingFicha.tamanhos && matchingFicha.tamanhos.length > 0) {
      // O tamanho ESCOLHIDO. O fallback para o primeiro cobre pedidos antigos
      // sendo editados, gravados antes de existir vinculo por id — nao o uso
      // normal, que era o defeito: preco e custos vinham sempre do tamanho 1.
      const tamanho =
        matchingFicha.tamanhos.find((t) => t.id === item.selectedTamanhoId) ||
        matchingFicha.tamanhos[0];

      // Acrescimo: so para cima. O preco da ficha e o piso, porque abaixo dele
      // o pedido nao cobriria os custos que ela cadastrou. Todo o valor a mais
      // vai para reposicao (ingrediente extra); mao de obra, despesas e
      // investimento ficam como na ficha.
      const unitAcrescimo = Math.max(0, parseNumeroDigitado(item.acrescimo || '0') || 0);
      const unitVendaFicha = tamanho.preco || 0;
      const unitVenda = unitVendaFicha + unitAcrescimo;
      const unitMaodeobra = tamanho.maoDeObraCost ?? matchingFicha.maoDeObraCost;
      const unitCusto = tamanho.custoCost ?? matchingFicha.custoCost;
      const unitInvestimento = tamanho.investimentoCost ?? matchingFicha.investimentoCost;
      // Reposicao nao e um campo gravado por tamanho — e a soma do custo dos
      // insumos DESTE tamanho, o mesmo calculo que o card da lista de Fichas
      // Tecnicas ja usa (ver FichasTecnicasModule.tsx, `repoTotal`). Ler
      // `matchingFicha.reposicaoCost` aqui lia um campo legado no nivel da
      // ficha que o formulario de Ficha Tecnica em 3 passos parou de
      // atualizar — ficava sempre 0, mesmo com insumos de custo real.
      const unitReposicao =
        (tamanho.ingredients || []).reduce((sum, ing) => sum + (ing.totalCost || 0), 0) +
        unitAcrescimo;

      return {
        name: matchingFicha.name,
        tamanhoLabel: tamanho.descricao || '',
        unitVendaFicha,
        unitAcrescimo,
        unitVenda,
        unitReposicao,
        unitMaodeobra,
        unitCusto,
        unitInvestimento,
        totalVenda: unitVenda * item.quantity,
        totalReposicao: unitReposicao * item.quantity,
        totalMaodeobra: unitMaodeobra * item.quantity,
        totalCusto: unitCusto * item.quantity,
        totalInvestimento: unitInvestimento * item.quantity,
      };
    }

    // If not found, use zeros
    return {
      name: item.productName,
      tamanhoLabel: '',
      unitVenda: 0,
      unitReposicao: 0,
      unitMaodeobra: 0,
      unitCusto: 0,
      unitInvestimento: 0,
      totalVenda: 0,
      totalReposicao: 0,
      totalMaodeobra: 0,
      totalCusto: 0,
      totalInvestimento: 0,
    };
  };

  const itemsBreakdownList = orderItems.map(getItemBreakdown);

  const totalItemsVenda = itemsBreakdownList.reduce((sum, b) => sum + b.totalVenda, 0);
  const totalItemsReposicao = itemsBreakdownList.reduce((sum, b) => sum + b.totalReposicao, 0);
  const totalItemsMaodeobra = itemsBreakdownList.reduce((sum, b) => sum + b.totalMaodeobra, 0);
  const totalItemsCusto = itemsBreakdownList.reduce((sum, b) => sum + b.totalCusto, 0);
  const totalItemsInvestimento = itemsBreakdownList.reduce((sum, b) => sum + b.totalInvestimento, 0);

  /** A lista do pedido como vai para `breakdown.itens` (ver o salvamento). */
  const montarItensDoBreakdown = () =>
    orderItems
      .filter((item) => item.productName)
      .map((item) => {
        const bd = getItemBreakdown(item);
        const ficha =
          item.productName === 'Outro / Personalizado' || item.montagem
            ? undefined
            : fichas.find((f) => normalizeName(f.name) === normalizeName(item.productName));
        return {
          fichaId: ficha?.id,
          nome: bd.name,
          tamanhoId: item.selectedTamanhoId || null,
          quantidade: item.quantity,
          valorUnitario: bd.unitVenda,
          valorTotal: bd.totalVenda,
          // Por unidade, ja somado dentro de valorUnitario. Guardado separado
          // para a edicao reabrir o campo "+ Acrescimo" com o valor certo.
          acrescimo: 'unitAcrescimo' in bd ? bd.unitAcrescimo : 0,
          personalizado: item.productName === 'Outro / Personalizado',
          // Bolo montado: cada parte com o seu tamanho e valor, para a folha
          // da cliente, a Ficha da Cozinha e a edicao remontarem o bolo.
          ...(item.montagem && 'conta' in bd && bd.conta
            ? {
                montado: {
                  tamanho: item.montagem.tamanho,
                  maoDeObraEditada: (item.montagem.maoDeObra || '').trim() ? bd.conta.maoDeObra : null,
                  partes: bd.conta.partes.map((p) => ({
                    fichaId: p.fichaId,
                    nome: p.nome,
                    categoria: p.categoria,
                    tamanhoId: p.tamanhoId,
                    valor: p.venda,
                  })),
                },
              }
            : {}),
        };
      });

  /**
   * Editar um pedido SEM mexer nos itens mantem o custo gravado no dia em que
   * ele foi lancado. As fichas agora calculam o custo pelo preco ATUAL dos
   * produtos (ver useFichasComCustoAtual); sem isto, corrigir o endereco de um
   * pedido do mes passado trocaria o lucro dele pelo preco de hoje da farinha.
   * Trocou ficha, tamanho ou quantidade: virou outro pedido, e o custo e
   * refeito com os precos atuais.
   */
  const custosGravadosDoPedido = (() => {
    if (type !== 'venda' || !editingTransaction?.breakdown) return null;
    const gravado = editingTransaction.breakdown as any;
    if (!Array.isArray(gravado.itens) || gravado.itens.length === 0) return null;
    const assinatura = (itens: any[]) =>
      JSON.stringify(
        itens.map((i) => [
          i.personalizado ? '' : String(i.fichaId ?? ''),
          i.tamanhoId || null,
          Number(i.quantidade) || 0,
          !!i.personalizado,
          i.personalizado ? Math.round((Number(i.valorUnitario) || 0) * 100) : null,
          Math.round((Number(i.acrescimo) || 0) * 100),
          i.montado
            ? [
                i.montado.tamanho,
                i.montado.maoDeObraEditada == null ? null : Math.round(Number(i.montado.maoDeObraEditada) * 100),
                (i.montado.partes || []).map((p: any) => `${p.fichaId}:${p.tamanhoId}`),
              ]
            : null,
        ])
      );
    if (assinatura(gravado.itens) !== assinatura(montarItensDoBreakdown())) return null;
    return {
      reposicao: Number(gravado.reposicao) || 0,
      maoDeObra: Number(gravado.maoDeObra) || 0,
      custos: Number(gravado.custos) || 0,
      investimento: Number(gravado.investimento) || 0,
    };
  })();
  const custoReposicaoDoPedido = custosGravadosDoPedido ? custosGravadosDoPedido.reposicao : totalItemsReposicao;
  const custoMaoDeObraDoPedido = custosGravadosDoPedido ? custosGravadosDoPedido.maoDeObra : totalItemsMaodeobra;
  const custoOperacionalDoPedido = custosGravadosDoPedido ? custosGravadosDoPedido.custos : totalItemsCusto;
  const custoInvestimentoDoPedido = custosGravadosDoPedido ? custosGravadosDoPedido.investimento : totalItemsInvestimento;

  // Delivery Calculations
  const deliveryFee = hasDelivery ? parseNumeroDigitado(deliveryFeeInput) || 0 : 0;

  // Addons Calculations
  const validAddons = hasAddons
    ? addons.filter((a) => (parseNumeroDigitado(a.value) || 0) > 0 || a.description.trim() !== '')
    : [];
  const totalAddonsValue = hasAddons
    ? addons.reduce((sum, a) => sum + (parseNumeroDigitado(a.value) || 0), 0)
    : 0;

  const grandTotalSalePrice = totalItemsVenda + deliveryFee + totalAddonsValue;

  // Order Items Manipulators
  const handleAddItem = () => {
    setOrderItems((prev) => [...prev, criarItemVazio(Date.now().toString())]);
  };

  const handleRemoveItem = (id: string) => {
    if (orderItems.length > 1) {
      setOrderItems((prev) => prev.filter((item) => item.id !== id));
    }
  };

  const handleUpdateItemProduct = (id: string, newProductName: string) => {
    setOrderItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;

        if (newProductName === 'Outro / Personalizado') {
          return {
            ...item,
            productName: newProductName,
            selectedTamanhoId: '',
            customDescription: '',
            customUnitValue: '',
            montagem: undefined,
          };
        }

        // Trocar de produto zera o tamanho: os ids sao de outra ficha agora.
        const matchingFicha = fichas.find(f => normalizeName(f.name) === normalizeName(newProductName));
        return {
          ...item,
          productName: newProductName,
          selectedTamanhoId: matchingFicha?.tamanhos?.[0]?.id || '',
          // Outro bolo, outra montagem: o acrescimo do anterior nao vale aqui.
          acrescimo: '',
          montagem: undefined,
        };
      })
    );
  };

  const handleUpdateItemTamanho = (id: string, tamanhoId: string) => {
    setOrderItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, selectedTamanhoId: tamanhoId } : item))
    );
  };

  const handleUpdateItemQuantity = (id: string, newQty: number) => {
    const validQty = Math.max(1, newQty);
    setOrderItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, quantity: validQty } : item))
    );
  };

  const handleUpdateCustomField = (id: string, field: 'customDescription' | 'customUnitValue', value: string) => {
    setOrderItems((prev) =>
      // Valor nao fica negativo: "-50" no personalizado descontava do pedido.
      prev.map((item) => (item.id === id ? { ...item, [field]: field === 'customUnitValue' ? value.replace(/-/g, '') : value } : item))
    );
  };

  // Sinal de menos e descartado: o acrescimo so soma.
  const handleUpdateItemAcrescimo = (id: string, value: string) => {
    setOrderItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, acrescimo: value.replace(/-/g, '') } : item))
    );
  };

  // "Produto pronto" | "Montar bolo". Trocar de jeito comeca o item do zero:
  // as escolhas de um nao servem para o outro.
  const handleModoDoItem = (id: string, modo: 'pronto' | 'montar') => {
    setOrderItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (modo === 'pronto') return item.montagem ? { ...criarItemVazio(item.id), quantity: item.quantity } : item;
        if (item.montagem) return item;
        const passos = passosDaMontagem(abasFichas);
        return {
          ...criarItemVazio(item.id),
          quantity: item.quantity,
          productName: BOLO_MONTADO,
          montagem: { tamanho: tamanhosDaMontagem(fichas, passos)[0] || '', escolhas: {}, maoDeObra: '' },
        };
      })
    );
  };

  const handleUpdateMontagem = (id: string, montagem: MontagemState) => {
    setOrderItems((prev) => prev.map((item) => (item.id === id ? { ...item, montagem } : item)));
  };

  // Addons Manipulators
  const handleToggleAddons = (enable: boolean) => {
    setHasAddons(enable);
    if (enable && addons.length === 0) {
      setAddons([{ id: Date.now().toString(), description: '', value: '', hasCost: false, costValue: '' }]);
    }
  };

  const handleAddAddonItem = () => {
    setAddons((prev) => [
      ...prev,
      { id: Date.now().toString(), description: '', value: '', hasCost: false, costValue: '' },
    ]);
  };

  const handleRemoveAddonItem = (id: string) => {
    setAddons((prev) => prev.filter((a) => a.id !== id));
  };

  const handleUpdateAddon = (id: string, field: keyof AddonItemState, val: any) => {
    const valor = field === 'value' && typeof val === 'string' ? val.replace(/-/g, '') : val;
    setAddons((prev) => prev.map((a) => (a.id === id ? { ...a, [field]: valor } : a)));
  };

  // --- Non-sale Handlers ---
  const handleQuantityChange = (newQty: number) => {
    const validQty = Math.max(1, newQty);
    setQuantity(validQty);
    const unitValNum = parseNumeroDigitado(unitValue) || 0;
    if (unitValNum > 0) {
      setTotalValue((validQty * unitValNum).toFixed(2).replace('.', ','));
    }
  };

  const handleUnitValueChange = (valStr: string) => {
    setUnitValue(valStr);
    const unitValNum = parseNumeroDigitado(valStr) || 0;
    if (unitValNum >= 0 && quantity > 0) {
      setTotalValue((quantity * unitValNum).toFixed(2).replace('.', ','));
    }
  };

  const handleTotalValueChange = (valStr: string) => {
    setTotalValue(valStr);
    const totalValNum = parseNumeroDigitado(valStr) || 0;
    if (totalValNum > 0 && quantity > 0) {
      setUnitValue((totalValNum / quantity).toFixed(2).replace('.', ','));
    }
  };

  /**
   * O atalho preenche a DESCRICAO e mais nada de valor.
   *
   * Antes escrevia tambem o valor unitario e o total, a partir de um preco
   * fixo no codigo que nao aparecia no botao. Quem clicasse em "Gas de
   * Cozinha" ganhava 115 no campo sem ver, e podia salvar sem reparar. Como o
   * app roda em regioes e moedas diferentes, nenhum preco de referencia se
   * sustenta — o valor e sempre digitado por quem lanca.
   */
  const applyPreset = (preset: BakeryPreset) => {
    setDescription(preset.name);
    if (
      preset.categoryTag === 'fixo' ||
      preset.categoryTag === 'variavel' ||
      preset.categoryTag === 'investimento'
    ) {
      setCostCategory(preset.categoryTag as CostCategory);
    }
  };

  const getPresetsForCurrentType = (): BakeryPreset[] => {
    switch (type) {
      case 'reposicao':
        return INGREDIENT_PRESETS;
      case 'maodeobra':
        return LABOR_PRESETS;
      case 'custo':
      case 'investimento':
        return COST_PRESETS;
      // 'venda' nao entra: os atalhos so aparecem quando o tipo NAO e venda,
      // e o pedido tem formulario proprio, movido a fichas tecnicas.
      default:
        return [];
    }
  };

  // --- Form Submit ---
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Substitui o balao de validacao nativo do navegador (form ganhou
    // `noValidate`): acha o primeiro campo obrigatorio vazio pela propria
    // API do DOM, pula pro passo dele (fluxo de venda, com 3 passos) e mostra
    // o card de erro customizado no lugar. Cobre tanto o botao "Confirmar e
    // Gravar" (tipos que nao sao venda) quanto o submit do passo 3 da venda.
    const form = pedidoFormRef.current;
    if (form && !form.checkValidity()) {
      const invalidField = form.querySelector<HTMLElement>(':invalid');
      const invalidStepEl = invalidField?.closest<HTMLElement>('[data-step]');
      const invalidStep = invalidStepEl ? (Number(invalidStepEl.dataset.step) as 1 | 2 | 3) : 1;
      setPedidoFormStep(invalidStep);
      setInvalidFieldId(invalidField?.id || null);
      requestAnimationFrame(() => invalidField?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      return;
    }
    setInvalidFieldId(null);

    // Pedido antigo, sem a lista de itens gravada. Deixar salvar aqui gravaria
    // o pedido com o que estiver na tela — provavelmente um item so — e mudaria
    // o valor em silencio, que e exatamente o defeito que esta correcao fecha.
    if (type === 'venda' && editingTransaction && pedidoSemItensDetalhados) {
      avisar(
        'Este pedido foi criado antes de o app guardar a lista de itens, então não dá para reabrir os itens com segurança.\n\n' +
          'Refaça os itens antes de salvar, ou cancele e lance o pedido de novo. Nada foi salvo.',
        { titulo: 'Refaça os itens antes de salvar' }
      );
      setPedidoFormStep(2);
      return;
    }

    if (type === 'venda' && !paymentStatus) {
      avisar('Escolha se o pedido está Pendente, com Sinal pago ou Pago.', { titulo: 'Falta o status do pagamento' });
      setPedidoFormStep(3);
      return;
    }

    // "Sinal pago" sem o valor do sinal nao diz quanto ainda falta receber.
    // Antes a escolha era so Pago/Pendente e um campo vazio virava "pago por
    // inteiro" em silencio (por isso existia a pergunta "o campo do sinal esta
    // vazio"); agora Pago e Pendente sao escolhas explicitas e limpam o sinal,
    // e so o "Sinal pago" exige o valor.
    if (type === 'venda' && paymentStatus === 'sinal' && !(parseNumeroDigitado(signalValue) > 0)) {
      avisar('Digite quanto a cliente já pagou de sinal, ou escolha "Pago" ou "Pendente".', { titulo: 'Falta o valor do sinal' });
      return;
    }

    // O limite do campo so vale ao digitar: diminuir os itens depois deixava o
    // sinal maior que o total, e o restante negativo descontava do "A receber".
    // Vem antes da pergunta sobre o total, para nao confirmar algo que nao grava.
    if (
      type === 'venda' &&
      paymentStatus === 'sinal' &&
      Math.round(parseNumeroDigitado(signalValue) * 100) > Math.round(grandTotalSalePrice * 100)
    ) {
      avisar(
        `O sinal de ${formatMoney(parseNumeroDigitado(signalValue))} é maior que o total do pedido, de ${formatMoney(grandTotalSalePrice)}. Corrija o valor do sinal para salvar.`,
        { titulo: 'Sinal maior que o total' }
      );
      return;
    }

    // Trava do centavo: o valor de um pedido nunca muda em silencio. Se o total
    // remontado divergir do gravado, a pessoa ve os dois valores e decide.
    // Antes isto BLOQUEAVA o salvamento sempre, e com isso nenhuma edicao que
    // mudasse o total (outro tamanho, outra quantidade, ficha que mudou de
    // preco) podia ser salva — o formulario so voltava para Produtos.
    // Cancelar sai antes de `setIsSaving`, entao nada e gravado.
    if (type === 'venda' && editingTransaction && totalGravadoDoPedido != null) {
      const remontado = Math.round(grandTotalSalePrice * 100) / 100;
      const gravado = Math.round(totalGravadoDoPedido * 100) / 100;
      if (Math.abs(remontado - gravado) >= 0.005) {
        const continuar = await perguntarMudancaDeTotal(gravado, remontado);
        if (!continuar) return;
      }
    }

    setIsSaving(true);

    try {
      if (type === 'venda') {
      // Item sem produto escolhido nao deve virar linha de pedido em silencio.
      // Era assim que o pedido saia com subtotal zero: o <select> exibia o
      // primeiro bolo da lista e ninguem percebia que nada fora escolhido.
      if (orderItems.some((item) => !item.productName)) {
        avisar('Escolha o produto de cada item do pedido antes de gravar.', { titulo: 'Falta escolher o produto' });
        return;
      }

      // Bolo montado precisa de ao menos uma parte, todas no tamanho do bolo.
      const montadoIncompleto = itemsBreakdownList.find((bd, idx) => orderItems[idx].montagem && 'conta' in bd && bd.conta && bd.conta.partes.length === 0);
      if (montadoIncompleto) {
        avisar('Escolha as partes do bolo montado antes de gravar.', { titulo: 'Falta montar o bolo' });
        return;
      }
      const montadoSemTamanho = itemsBreakdownList.find((bd, idx) => orderItems[idx].montagem && 'conta' in bd && bd.conta && bd.conta.semOTamanho.length > 0);
      if (montadoSemTamanho && 'conta' in montadoSemTamanho && montadoSemTamanho.conta) {
        avisar(
          `${montadoSemTamanho.conta.semOTamanho.join(', ')} não tem o tamanho escolhido. Troque o tamanho do bolo ou desmarque.`,
          { titulo: 'Parte sem esse tamanho' }
        );
        return;
      }

      if (grandTotalSalePrice <= 0) {
        avisar('Por favor, selecione ao menos um produto válido com valor maior que zero.', { titulo: 'Pedido sem valor' });
        return;
      }

      // Build Order Description
      const descParts = orderItems.map((item, idx) => {
        const bd = itemsBreakdownList[idx];
        const qtyPrefix = item.quantity > 1 ? `${item.quantity}x ` : '';
        // "Bolo montado 20 cm: Massa branca, Chocolate, Frutas vermelhas".
        if (item.montagem && 'conta' in bd && bd.conta) {
          return `${qtyPrefix}${bd.name}: ${bd.conta.partes.map((p) => p.nome).join(', ')}`;
        }
        // A descricao do tamanho vem da ficha ("15 fatias", "20 cm"). Antes o
        // sufixo era montado aqui com o numero de fatias e uma unidade chutada
        // pelo nome do produto, o que produzia "(0 cm)" em todo pedido.
        return bd.tamanhoLabel
          ? `${qtyPrefix}${bd.name} (${bd.tamanhoLabel})`
          : `${qtyPrefix}${bd.name}`;
      });

      let descStr = descParts.join(' + ');
      if (hasDelivery && deliveryFee > 0) {
        descStr += ` + Entrega`;
      }
      if (validAddons.length > 0) {
        const addonsNames = validAddons
          .map((a) => a.description.trim() || 'Adicional')
          .join(', ');
        descStr += ` + Adicional (${addonsNames})`;
      }

      // Build Order Notes for automatic calculation parsing
      // As anotacoes guardam SO o que a pessoa escreveu.
      //
      // Antes, o app montava aqui um texto proprio ("Breakdown: Reposicao
      // $0,00... Taxa de Entrega: $25,00. Adicionais: Vela: $20,00. Obs: ...")
      // e gravava tudo junto neste campo. Ao reabrir a edicao, esse texto
      // inteiro voltava para a caixa de observacoes e era embrulhado dentro de
      // si mesmo no proximo salvamento: "Breakdown:" aparecia duas vezes depois
      // da primeira edicao, tres depois da segunda, e o texto so crescia.
      //
      // Ele existia como fonte de dado, para reconstruir a taxa de entrega e a
      // composicao de pedidos sem `breakdown` gravado. Hoje isso tudo vive
      // estruturado no proprio `breakdown` — composicao, itens, adicionais e
      // entrega — entao o texto nao tem mais funcao.
      //
      // `parseSaleDetail` continua lendo este campo por regex, mas SO quando
      // nao ha `breakdown`: pedidos muito antigos, cujas anotacoes nao sao
      // reescritas (a edicao deles fica bloqueada). Eles seguem funcionando.
      const notesStr = notes.trim();

      const pedidoGravou = await onSave(
        {
          type: 'venda',
          description: descStr,
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
          // Sem `|| undefined`: `''` aqui significa "removida" e precisa chegar
          // ao banco como NULL. Colapsar para `undefined` faria o clique no X
          // ser silenciosamente ignorado, porque o campo seria omitido.
          customerPhotoUrl,
          eventDate: eventDate || undefined,
          deliveryTime: deliveryTime.trim() || undefined,
          deliveryAddress: deliveryAddress.trim() || undefined,
          observations: observations.trim() || undefined,
          inspirationImage,
          quantity: orderItems.reduce((acc, i) => acc + i.quantity, 0),
          unitValue: grandTotalSalePrice,
          totalValue: grandTotalSalePrice,
          // So "Sinal pago" leva o sinal; Pago e Pendente gravam sem ele.
          signalValue: paymentStatus === 'sinal' && signalValue ? parseNumeroDigitado(signalValue) : undefined,
          date: eventDate || getTodayIso(),
          paymentMethod,
          paymentStatus: statusParaGravar,
          notes: notesStr,
          // A ficha nao e escolhida na tela: o sistema casa cada item do pedido
          // com sua ficha pelo nome do produto. Ver utils/fichaMatcher.ts.
          // Fotografia da composicao no momento do lancamento. Estes numeros ja
          // estavam calculados aqui e eram JOGADOS FORA — as telas depois os
          // reconstruiam por regex em cima do texto de `notes`, ou recalculando
          // pelo custo atual da ficha. Ver [[SaleBreakdown]].
          breakdown: {
            reposicao: custoReposicaoDoPedido,
            maoDeObra: custoMaoDeObraDoPedido,
            custos: custoOperacionalDoPedido,
            investimento: custoInvestimentoDoPedido,
            delivery: hasDelivery ? deliveryFee : 0,
            adicionais: totalAddonsValue,
            // A lista do pedido, item por item, COM O VALOR DE CADA UM.
            //
            // Nada disto existia gravado: `ficha_itens` guarda ficha, nome,
            // quantidade e tamanho — sem valor, sem o item "Outro /
            // Personalizado" (que e descartado la) e somando numa linha so dois
            // itens da mesma ficha. Por isso a edicao remontava o pedido
            // adivinhando pelo texto da descricao e errava: tres itens de
            // fichas diferentes viravam um, e um pedido de $250,00 virava
            // $205,00 ao ser salvo sem nenhuma alteracao.
            //
            // Fica aqui, e nao em `ficha_itens`, de proposito: aquele campo
            // alimenta a baixa de estoque e mexer no formato dele arriscaria o
            // estoque sem necessidade. A coluna `breakdown` e livre e aceita
            // campos novos sem mudanca de banco.
            itens: montarItensDoBreakdown(),
            // Os adicionais, um por linha, pelo mesmo motivo dos itens: ate
            // aqui eles so existiam dentro do texto das anotacoes ("Adicionais:
            // Vela: $20,00"), e a edicao nao sabia remonta-los — sumiam ao
            // salvar, levando o valor deles embora do total. O campo
            // `adicionais` logo acima continua sendo so o TOTAL, que e o que
            // `parseSaleDetail` le; esta lista e informacao nova ao lado dele.
            //
            // Guardado como lista, e nao relido do texto, tambem porque o texto
            // e ambiguo: um adicional chamado "Topo, com flores" quebra
            // qualquer separacao por virgula.
            adicionaisDetalhados: validAddons.map((a) => ({
              nome: a.description.trim() || 'Adicional',
              valor: parseNumeroDigitado(a.value) || 0,
              temCusto: !!a.hasCost,
              custo: a.hasCost ? parseNumeroDigitado((a.costValue || '0')) || 0 : 0,
            })),
          },
          // Bolo montado baixa o estoque de cada parte, no tamanho do bolo. O
          // id da ficha vai como nome: findFichaForProduct casa por id primeiro.
          fichaItems: buildFichaItems(
            orderItems.flatMap((item, idx) => {
              const bd = itemsBreakdownList[idx];
              if (item.montagem && 'conta' in bd && bd.conta) {
                return bd.conta.partes
                  .filter((p) => p.tamanhoId)
                  .map((p) => ({ productName: p.fichaId, quantity: item.quantity, selectedTamanhoId: p.tamanhoId || '' }));
              }
              return [{
                productName: item.productName,
                quantity: item.quantity,
                customDescription: item.customDescription,
                selectedTamanhoId: item.selectedTamanhoId,
              }];
            }),
            fichas
          ),
        },
        editingTransaction?.id
      );

      // Recusado pelo banco: o alerta com o motivo ja apareceu (App); a janela
      // fica aberta com tudo o que foi preenchido, para tentar de novo.
      if (!pedidoGravou) return;

      // Confete so depois que o pedido gravou de verdade.
      if (!editingTransaction) {
        try {
          confetti({
            particleCount: 50,
            spread: 60,
            origin: { y: 0.7 },
            colors: ['#34d399', '#f472b6', '#fbbf24'],
          });
        } catch (e) {
          // Safe fail
        }
      }

      onClose();
      return;
    }

    // Standard submission for non-sale types
    if (!description.trim()) {
      avisar('Por favor, informe uma descrição ou nome do lançamento.', { titulo: 'Falta a descrição' });
      return;
    }

    const parsedUnit = parseNumeroDigitado(unitValue) || 0;
    const parsedTotal =
      parseNumeroDigitado(totalValue) || quantity * parsedUnit;

    if (parsedTotal <= 0) {
      avisar('Por favor, digite um valor válido maior que zero.', { titulo: 'Falta o valor' });
      return;
    }

    // Daqui para baixo o tipo NUNCA e 'venda': o ramo da venda termina com
    // `onSave` e `return` la em cima. O sinal so existe em venda, e e gravado
    // dentro daquele ramo — aqui ele e sempre indefinido. Antes a linha
    // comparava com 'venda', uma condicao que nunca podia ser verdadeira.
    const parsedSignalValue = undefined;

    const gravou = await onSave(
      {
        type,
        description: description.trim(),
        quantity,
        unitValue: parsedUnit,
        totalValue: parsedTotal,
        signalValue: parsedSignalValue,
        date,
        supplier: type === 'reposicao' ? supplier.trim() : undefined,
        laborPeriod: type === 'maodeobra' ? laborPeriod : undefined,
        category: type === 'custo' || type === 'investimento' ? costCategory : undefined,
        notes: notes.trim(),
      },
      editingTransaction?.id
    );

    if (!gravou) return;

    onClose();
    setIsSaving(false);
    setShowSuccessToast(true);
    setTimeout(() => setShowSuccessToast(false), 2000);
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[99999] flex items-end sm:items-center justify-center bg-neutral-900/80 backdrop-blur-xs p-0 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      onClick={tentarFechar}
    >
      <div
        className="w-full max-w-xl bg-[#F6F2F5] rounded-t-xl sm:rounded-xl shadow-highlight overflow-hidden max-h-[92vh] flex flex-col animate-slideUp"
        aria-labelledby="transactionModalTitle"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div style={{ background: 'linear-gradient(155deg, #3A2350 0%, #6E3F72 60%, #A85E86 100%)', padding: type === 'venda' ? '18px 20px 16px' : undefined }} className={type === 'venda' ? 'flex flex-col gap-3.5' : 'px-5 py-4 flex items-center justify-between'}>
          <div className="flex items-center justify-between gap-3">
            <span id="transactionModalTitle" style={{ fontFamily: "'Instrument Serif', serif", fontSize: '18px', color: 'white' }}>
              {editingTransaction
                ? 'Editar Lançamento'
                : type === 'venda'
                ? '🎂 Lançar Novo Pedido'
                : `Novo Registro: ${typeDetails.label}`}
            </span>
            <button
              onClick={tentarFechar}
              className="w-8 h-8 rounded-full bg-white/80 hover:bg-white text-[#3A2350] flex items-center justify-center transition-colors shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {type === 'venda' && (
            <div style={{ display: 'flex', gap: '8px' }}>
              {([
                { n: 1 as const, label: '1 · Cliente' },
                { n: 2 as const, label: '2 · Produtos' },
                { n: 3 as const, label: '3 · Pagamento' },
              ]).map((s) => (
                <button
                  key={s.n}
                  type="button"
                  onClick={() => setPedidoFormStep(s.n)}
                  style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                >
                  <div style={{ height: '3px', borderRadius: '2px', background: pedidoFormStep >= s.n ? '#F5B9C6' : 'rgba(255,255,255,0.25)' }} />
                  <span style={{ fontSize: '12px', fontWeight: 600, color: pedidoFormStep === s.n ? '#fff' : 'rgba(255,255,255,0.6)', textAlign: 'left' }}>
                    {s.label}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Modal Body */}
        <form
          id="pedido-form"
          ref={pedidoFormRef}
          onSubmit={handleSubmit}
          onInputCapture={marcarQueMexeu}
          onChangeCapture={marcarQueMexeu}
          onClickCapture={(e) => {
            if ((e.target as HTMLElement).closest('button')) marcarQueMexeu();
          }}
          noValidate
          style={{ fontFamily: "'Manrope', sans-serif" }}
          className="p-5 overflow-y-auto space-y-4 flex-1 stagger-children"
        >
          {/* Aqui ficava o seletor "Tipo do Lançamento", com Venda / Pedido,
              Estoque / Compra e Custo / Invest.

              As duas ultimas duplicavam, de forma incompleta, o que as abas
              Compras e Custos ja fazem direito — sem unidade de medida e sem
              entrar no estoque de verdade. Trocar de tipo aqui levava a
              confeiteira para um caminho pior do que o da aba propria.

              Só o SELETOR saiu. Os ramos `reposicao`, `custo` e `maodeobra`
              deste formulario continuam vivos, mas cada um por uma porta
              diferente:

              - `custo` / `maodeobra`: a aba Empresa (CostsModule) abre este
                modal com `initialType` de um dos dois.
              - `venda`: Pedidos, Inicio e o calendario.
              - `reposicao`: NAO ha quem abra este modal com esse
                `initialType`. Quem LANCA uma compra usa o formulario proprio
                do BalancesAndExpensesModule, embutido na aba Compras dentro
                de Produtos — que nunca passa por aqui. O ramo continua
                alcancavel apenas por EDICAO: o botao de editar da lista de
                compras cai neste modal pelo `editingTransaction`.

              O tipo agora vem sempre de quem abriu o modal, que e o unico que
              sabe o contexto. */}

          {/* ================================================== */}
          {/* SALES ORDER FORM, 3 PASSOS — ver "Pedido - Novo.dc.html" */}
          {/* Os 3 passos ficam sempre montados (display, nao desmontagem) */}
          {/* — mesma prevencao aplicada em Ficha Tecnica: campos required */}
          {/* escondidos num passo nao-ativo ficam nao-focaveis, e sem o    */}
          {/* handler validity-aware do botao "Confirmar" o submit falharia */}
          {/* silenciosamente. */}
          {/* ================================================== */}
          {type === 'venda' && (
            <div className="space-y-4">
              {/* PASSO 1 — CLIENTE */}
              <div data-step={1} style={{ display: pedidoFormStep === 1 ? 'flex' : 'none', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                  <span style={{ fontSize: '13px', color: '#7A6E80' }}>Dados da(o) cliente</span>
                  <button
                    type="button"
                    onClick={() => setShowPdfQuoteModal(true)}
                    style={{ display: 'flex', alignItems: 'center', gap: '7px', border: '1px solid rgba(58,35,80,0.16)', borderRadius: '9px', padding: '8px 12px', fontSize: '12px', fontWeight: 600, color: '#3A2350', background: 'none', cursor: 'pointer' }}
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Gerar orçamento</span>
                  </button>
                </div>

                <div style={{ background: '#fff', borderRadius: '16px', boxShadow: '0 8px 20px rgba(58,35,80,0.09)', padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <div className="relative" ref={customerBoxRef}>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '6px' }}>
                      Nome da(o) cliente
                    </label>
                    <input
                      type="text"
                      placeholder="Ex: Camila Santos..."
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(capitalizeFirstLetter(e.target.value));
                        setShowCustomerList(true);
                        setHighlightedCustomer(-1);
                      }}
                      onFocus={() => setShowCustomerList(true)}
                      onKeyDown={handleCustomerKeyDown}
                      autoComplete="off"
                      role="combobox"
                      aria-expanded={showCustomerList}
                      aria-controls="lista-clientes"
                      style={{ width: '100%', border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '12px', fontSize: '15px', background: '#FAF7FA' }}
                    />
                    {showCustomerList && matchingCustomers.length > 0 && (
                      <div className="absolute z-20 mt-1 w-full">
                        <ul
                          id="lista-clientes"
                          role="listbox"
                          ref={customerListRef}
                          onScroll={updateCustomerScrollHint}
                          className="max-h-[188px] overflow-y-auto bg-white border border-[#E6E1DB] rounded-xl shadow-lg"
                        >
                          {matchingCustomers.map((c, i) => (
                            <li key={c.id} role="option" aria-selected={i === highlightedCustomer}>
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  applyCustomer(c);
                                }}
                                onMouseEnter={() => setHighlightedCustomer(i)}
                                className={`w-full text-left px-3 py-2 flex items-center gap-2 transition-colors ${
                                  i === highlightedCustomer ? 'bg-pink-100' : 'hover:bg-pink-50'
                                }`}
                              >
                                {c.photoUrl ? (
                                  <img src={c.photoUrl} alt="" className="w-6 h-6 rounded-full object-cover shrink-0" />
                                ) : (
                                  <span className="w-6 h-6 rounded-full bg-pink-200 text-pink-900 text-[12px] font-black flex items-center justify-center shrink-0">
                                    {c.name.charAt(0).toUpperCase()}
                                  </span>
                                )}
                                <span className="min-w-0">
                                  <span className="block text-xs font-bold text-neutral-900 truncate">{c.name}</span>
                                  {c.phone && (
                                    <span className="block text-[12px] text-neutral-600 truncate">{c.phone}</span>
                                  )}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                        {hasMoreCustomersBelow && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute bottom-0 left-0 right-0 h-7 rounded-b-xl bg-gradient-to-t from-white via-white/80 to-transparent"
                          />
                        )}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80' }}>Telefone / WhatsApp</label>
                    <input
                      type="text"
                      placeholder={exemplos.telefone}
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      style={{ border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '12px', fontSize: '15px', background: '#FAF7FA' }}
                    />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80' }}>Endereço de entrega</label>
                    <input
                      type="text"
                      placeholder={`Ex: ${exemplos.rua}, ${exemplos.cidades.split(",")[0]}`}
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      style={{ border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '12px', fontSize: '15px', background: '#FAF7FA' }}
                    />
                  </div>

                  {/* Data da entrega: veio do passo de Pagamento para ficar junto
                      do endereco e do horario. Continua obrigatoria; se faltar,
                      salvar pula de volta para este passo (ver [data-step]). */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80' }}>Data da entrega</label>
                    <CampoData
                      id="pedido-data-entrega"
                      required
                      value={eventDate}
                      onChange={(v) => {
                        setEventDate(v);
                        setEventDateTouched(true);
                        if (invalidFieldId === 'pedido-data-entrega') setInvalidFieldId(null);
                      }}
                      style={{ border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '12px', fontSize: '15px', background: '#FAF7FA', color: '#241B2B' }}
                    />
                    {invalidFieldId === 'pedido-data-entrega' && <FieldValidationError />}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80' }}>Horário de entrega / retirada</label>
                    <input
                      type="time"
                      value={deliveryTime}
                      onChange={(e) => setDeliveryTime(e.target.value)}
                      style={{ border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '12px', fontSize: '15px', background: '#FAF7FA', color: '#241B2B' }}
                    />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80' }}>Observações do pedido</label>
                    <input
                      type="text"
                      placeholder="Ex: Cliente escolheu folhas amarelas..."
                      value={observations}
                      onChange={(e) => setObservations(e.target.value)}
                      style={{ border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '12px', fontSize: '15px', background: '#FAF7FA' }}
                    />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80' }}>Foto de inspiração</label>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          setInspirationImage(await compressImageFile(file));
                        } catch (err: any) {
                          avisar(mensagemDeErro(err, 'Não foi possível usar esta imagem.'), { titulo: 'Não deu para usar a foto' });
                        }
                      }}
                      className="hidden"
                      id="inspiration-upload-input-stepped"
                    />
                    <label
                      htmlFor="inspiration-upload-input-stepped"
                      style={{ display: 'flex', alignItems: 'center', gap: '12px', border: '1px dashed rgba(58,35,80,0.22)', borderRadius: '12px', padding: '12px', background: '#FAF7FA', cursor: 'pointer' }}
                    >
                      <div style={{ width: '44px', height: '44px', borderRadius: '10px', background: '#F3E9F3', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <ImageIcon className="w-5 h-5" style={{ color: '#6E3F72' }} strokeWidth={2} />
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        <span style={{ fontSize: '14px', fontWeight: 600, color: '#3A2350' }}>
                          {inspirationImage ? 'Trocar foto' : 'Carregar foto'}
                        </span>
                        <span style={{ fontSize: '12px', color: '#7A6E80' }}>Referência enviada pela cliente</span>
                      </div>
                    </label>
                    {inspirationImage && (
                      <div className="relative w-12 h-12 rounded-xl overflow-hidden border border-[#E6E1DB] shrink-0">
                        <img src={inspirationImage} alt="Inspiração" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={async () => {
                            if (await perguntar('A foto de referência sai deste pedido quando você gravar.', { titulo: 'Remover a foto?', confirmar: 'Remover', cancelar: 'Manter', perigo: true })) setInspirationImage('');
                          }}
                          className="absolute top-0 right-0 bg-[#C4626F] text-white p-0.5"
                          title="Remover foto"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* PASSO 2 — PRODUTOS */}
              <div data-step={2} style={{ display: pedidoFormStep === 2 ? 'flex' : 'none', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                  <span style={{ fontSize: '13px', color: '#7A6E80' }}>
                    {orderItems.length === 1 ? '1 item no pedido' : `${orderItems.length} itens no pedido`}
                  </span>
                  <span style={{ fontSize: '12px', color: '#A096A6' }}>Valores preenchidos automaticamente</span>
                </div>

                {orderItems.map((item, index) => {
                  const bd = itemsBreakdownList[index];
                  const matchingFicha = fichas.find(f => normalizeName(f.name) === normalizeName(item.productName));
                  const availableOptions = matchingFicha
                    ? matchingFicha.tamanhos.map((t) => ({ id: t.id, label: t.descricao || 'Tamanho', venda: t.preco }))
                    : [];

                  return (
                    <div key={item.id} style={{ background: '#fff', borderRadius: '16px', boxShadow: '0 8px 20px rgba(58,35,80,0.09)', padding: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{ width: '24px', height: '24px', borderRadius: '8px', background: '#3A2350', color: '#fff', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {index + 1}
                        </div>
                        <span style={{ fontSize: '14px', fontWeight: 700, color: '#3A2350' }}>Item {index + 1}</span>
                        {orderItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item.id)}
                            style={{ marginLeft: 'auto', fontSize: '12px', color: '#C9C0CD', background: 'none', border: 'none', cursor: 'pointer' }}
                          >
                            Remover
                          </button>
                        )}
                      </div>

                      {(item.montagem || categoriasDeMontagem(abasFichas).length > 0) && (
                        <div role="group" aria-label="Tipo do item" style={{ display: 'flex', background: '#F1ECF2', borderRadius: '11px', padding: '3px' }}>
                          {(['pronto', 'montar'] as const).map((modo) => {
                            const ativo = modo === 'montar' ? !!item.montagem : !item.montagem;
                            return (
                              <button
                                key={modo}
                                type="button"
                                aria-pressed={ativo}
                                onClick={() => handleModoDoItem(item.id, modo)}
                                style={{
                                  flex: 1, minHeight: '40px', padding: '8px', borderRadius: '9px', fontSize: '13px', fontWeight: 700,
                                  cursor: 'pointer', border: 'none', background: ativo ? '#3A2350' : 'transparent', color: ativo ? '#fff' : '#7A6E80',
                                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                                }}
                              >
                                {modo === 'pronto' ? <Cake aria-hidden="true" style={{ width: 14, height: 14 }} /> : <Layers aria-hidden="true" style={{ width: 14, height: 14 }} />}
                                {modo === 'pronto' ? 'Produto pronto' : 'Montar bolo'}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {item.montagem && 'conta' in bd && bd.conta ? (
                        <MontarBoloItem
                          itemId={item.id}
                          montagem={item.montagem}
                          conta={bd.conta}
                          fichas={fichas}
                          config={abasFichas}
                          quantidade={item.quantity}
                          formatMoney={formatMoney}
                          currencySymbol={currencySymbol}
                          onChange={(m) => handleUpdateMontagem(item.id, m)}
                        />
                      ) : (
                      <>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80' }}>Escolha o produto *</label>
                        {fichas.length === 0 ? (
                          <div style={{ padding: '12px', background: '#FAF7FA', border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', fontSize: '12px', color: '#7A6E80' }}>
                            ⚠️ Nenhum produto cadastrado ainda. Cadastre produtos na aba <strong>Fichas Técnicas</strong>.
                          </div>
                        ) : (
                          /*
                            O `required` nativo saiu junto com o `<select>`, e
                            isso NAO abre buraco: `handleSubmit` ja barra item
                            sem produto por conta propria (ver a checagem de
                            `!item.productName`, com o alerta "Escolha o produto
                            de cada item"), justamente porque a validacao nativa
                            nao cobria o caso do primeiro bolo aparecer
                            pre-selecionado sem ninguem ter escolhido.

                            O `<optgroup>` de "✨ Outro" tambem saiu: ele
                            agrupava um unico item, e o proprio rotulo ja carrega
                            o ✨ que o separava visualmente.
                          */
                          <CaixaDeProduto
                            value={item.productName}
                            placeholder="Selecione ou digite o produto…"
                            ariaLabel="Produto do item do pedido"
                            onChange={(v) => {
                              handleUpdateItemProduct(item.id, v);
                              if (invalidFieldId === `pedido-produto-${item.id}`) setInvalidFieldId(null);
                            }}
                            options={cakeNamesList.map((name) => ({ value: name, label: name }))}
                            valorOutro="Outro / Personalizado"
                            rotuloOutro="✨ Outro / Personalizado"
                            onUsarComoOutro={(nome) => {
                              // As duas atualizacoes sao funcionais: a segunda
                              // preenche o nome depois que a primeira zerou o item.
                              handleUpdateItemProduct(item.id, 'Outro / Personalizado');
                              handleUpdateCustomField(item.id, 'customDescription', capitalizeFirstLetter(nome));
                              if (invalidFieldId === `pedido-produto-${item.id}`) setInvalidFieldId(null);
                            }}
                          />
                        )}
                        {invalidFieldId === `pedido-produto-${item.id}` && <FieldValidationError />}
                      </div>

                      {item.productName === 'Outro / Personalizado' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '4px' }}>
                              Nome / Descrição do item
                            </label>
                            <input
                              id={`pedido-desc-item-${item.id}`}
                              type="text"
                              required
                              placeholder="Ex: Bolo Especial Morango"
                              value={item.customDescription || ''}
                              onChange={(e) => {
                                handleUpdateCustomField(item.id, 'customDescription', capitalizeFirstLetter(e.target.value));
                                if (invalidFieldId === `pedido-desc-item-${item.id}`) setInvalidFieldId(null);
                              }}
                              style={{ width: '100%', border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '10px', fontSize: '13px', background: '#FAF7FA' }}
                            />
                            {invalidFieldId === `pedido-desc-item-${item.id}` && <FieldValidationError />}
                          </div>
                          <div>
                            <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '4px' }}>
                              Preço de venda ({currencySymbol})
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              placeholder="0,00"
                              value={item.customUnitValue || ''}
                              onChange={(e) => handleUpdateCustomField(item.id, 'customUnitValue', e.target.value)}
                              style={{ width: '100%', border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '10px', fontSize: '13px', background: '#FAF7FA' }}
                            />
                          </div>
                        </div>
                      ) : (
                        <div>
                          <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '6px' }}>
                            Tamanho / medida
                          </label>
                          <div className="flex flex-wrap gap-1.5">
                            {availableOptions.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => handleUpdateItemTamanho(item.id, opt.id)}
                                style={{
                                  padding: '7px 14px',
                                  borderRadius: '9px',
                                  fontSize: '12px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  border: item.selectedTamanhoId === opt.id ? '1px solid #3A2350' : '1px solid rgba(58,35,80,0.16)',
                                  background: item.selectedTamanhoId === opt.id ? '#3A2350' : '#fff',
                                  color: item.selectedTamanhoId === opt.id ? '#fff' : '#3A2350',
                                }}
                              >
                                {opt.label} ({formatMoney(opt.venda)})
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {item.productName !== 'Outro / Personalizado' && item.selectedTamanhoId && (
                        <div>
                          <label
                            htmlFor={`pedido-acrescimo-${item.id}`}
                            style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '4px' }}
                          >
                            + Acréscimo <span style={{ fontWeight: 500 }}>(opcional{item.quantity > 1 ? ', por unidade' : ''})</span>
                          </label>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              border: '1px solid rgba(58,35,80,0.22)',
                              borderRadius: '10px',
                              padding: '0 10px',
                              background: '#fff',
                            }}
                            className="focus-within:ring-2 focus-within:ring-[#3A2350]/25"
                          >
                            <span style={{ fontSize: '14px', fontWeight: 700, color: '#3A2350' }}>+ {currencySymbol}</span>
                            <input
                              id={`pedido-acrescimo-${item.id}`}
                              type="text"
                              inputMode="decimal"
                              placeholder="0,00"
                              value={item.acrescimo || ''}
                              onChange={(e) => handleUpdateItemAcrescimo(item.id, e.target.value)}
                              style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', padding: '11px 0', fontSize: '15px', fontWeight: 700, color: '#3A2350', background: 'transparent' }}
                            />
                            <Pencil aria-hidden="true" style={{ width: '15px', height: '15px', color: '#7A6E80', flexShrink: 0 }} />
                          </div>
                          <p style={{ fontSize: '12px', color: '#7A6E80', marginTop: '5px', lineHeight: 1.4 }}>
                            Extras da montagem (morango, Nutella…). Só soma ao preço da ficha e entra como reposição.
                          </p>
                        </div>
                      )}

                      </>
                      )}

                      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '12px', paddingTop: '12px', borderTop: '1px solid rgba(58,35,80,0.08)' }}>
                        <div>
                          <span style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '6px' }}>Quantidade</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <button
                              type="button"
                              onClick={() => handleUpdateItemQuantity(item.id, item.quantity - 1)}
                              style={{ width: '36px', height: '36px', borderRadius: '10px', border: '1px solid rgba(58,35,80,0.16)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px', fontWeight: 700, color: '#3A2350', background: '#fff', cursor: 'pointer' }}
                            >
                              −
                            </button>
                            <span style={{ minWidth: '24px', textAlign: 'center', fontSize: '15px', fontWeight: 700 }}>{item.quantity}</span>
                            <button
                              type="button"
                              onClick={() => handleUpdateItemQuantity(item.id, item.quantity + 1)}
                              style={{ width: '36px', height: '36px', borderRadius: '10px', border: '1px solid rgba(58,35,80,0.16)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px', fontWeight: 700, color: '#3A2350', background: '#fff', cursor: 'pointer' }}
                            >
                              +
                            </button>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <span style={{ fontSize: '12px', color: '#7A6E80', display: 'block' }}>Subtotal do item</span>
                          <span style={{ fontSize: '18px', fontWeight: 700, color: '#3A2350' }}>{formatMoney(bd.totalVenda)}</span>
                          {item.montagem && 'conta' in bd && bd.conta && bd.conta.partes.length > 0 && (
                            <span style={{ fontSize: '11px', color: '#7A6E80', display: 'block', marginTop: '2px' }}>
                              soma de {bd.conta.partes.length === 1 ? '1 parte' : `${bd.conta.partes.length} partes`}
                              {item.quantity > 1 ? ` · ×${item.quantity}` : ''}
                            </span>
                          )}
                          {'unitAcrescimo' in bd && bd.unitAcrescimo > 0 && (
                            <span style={{ fontSize: '11px', color: '#7A6E80', display: 'block', marginTop: '2px' }}>
                              ficha {formatMoney(bd.unitVendaFicha)} + {formatMoney(bd.unitAcrescimo)}
                              {item.quantity > 1 ? ` · ×${item.quantity}` : ''}
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '8px' }}>
                        <div style={{ background: '#F6F2F5', borderRadius: '10px', padding: '9px 11px' }}>
                          <span style={{ fontSize: '12px', color: '#7A6E80', display: 'block' }}>Reposição</span>
                          <span style={{ fontSize: '13px', fontWeight: 700 }}>{formatMoney(bd.totalReposicao)}</span>
                        </div>
                        <div style={{ background: '#F6F2F5', borderRadius: '10px', padding: '9px 11px' }}>
                          <span style={{ fontSize: '12px', color: '#7A6E80', display: 'block' }}>Mão de obra</span>
                          <span style={{ fontSize: '13px', fontWeight: 700, color: '#7E4F9E' }}>{formatMoney(bd.totalMaodeobra)}</span>
                        </div>
                        <div style={{ background: '#F6F2F5', borderRadius: '10px', padding: '9px 11px' }}>
                          <span style={{ fontSize: '12px', color: '#7A6E80', display: 'block' }}>Despesas</span>
                          <span style={{ fontSize: '13px', fontWeight: 700 }}>{formatMoney(bd.totalCusto)}</span>
                        </div>
                        <div style={{ background: '#F6F2F5', borderRadius: '10px', padding: '9px 11px' }}>
                          <span style={{ fontSize: '12px', color: '#7A6E80', display: 'block' }}>Investimento</span>
                          <span style={{ fontSize: '13px', fontWeight: 700 }}>{formatMoney(bd.totalInvestimento)}</span>
                        </div>
                      </div>

                      {item.productName === 'Outro / Personalizado' && !proporcoesDoCatalogo && (
                        <p className="text-[12px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                          ⚠️ Sem fichas técnicas cadastradas, não dá para estimar os custos deste item. Os valores acima ficam zerados.
                        </p>
                      )}
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={handleAddItem}
                  style={{ border: '1px dashed rgba(58,35,80,0.25)', borderRadius: '12px', padding: '14px', textAlign: 'center', fontSize: '13px', fontWeight: 600, color: '#6E3F72', background: 'none', cursor: 'pointer' }}
                >
                  + Adicionar outro item ao mesmo pedido
                </button>

                <div style={{ background: '#fff', borderRadius: '16px', boxShadow: '0 8px 20px rgba(58,35,80,0.09)', padding: '6px 16px', display: 'flex', flexDirection: 'column' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '13px 0', borderBottom: '1px solid rgba(58,35,80,0.07)' }}>
                    <span style={{ fontSize: '14px', fontWeight: 600 }}>Entrega (delivery)</span>
                    <div style={{ display: 'flex', background: '#F1ECF2', borderRadius: '9px', padding: '3px' }}>
                      <button
                        type="button"
                        onClick={() => { setHasDelivery(false); setDeliveryFeeInput(''); }}
                        style={{ padding: '7px 14px', borderRadius: '7px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', border: 'none', background: !hasDelivery ? '#3A2350' : 'transparent', color: !hasDelivery ? '#fff' : '#7A6E80' }}
                      >
                        Não
                      </button>
                      <button
                        type="button"
                        onClick={() => setHasDelivery(true)}
                        style={{ padding: '7px 14px', borderRadius: '7px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', border: 'none', background: hasDelivery ? '#3A2350' : 'transparent', color: hasDelivery ? '#fff' : '#7A6E80' }}
                      >
                        Sim
                      </button>
                    </div>
                  </div>

                  {hasDelivery && (
                    <div style={{ padding: '13px 0', borderBottom: '1px solid rgba(58,35,80,0.07)' }}>
                      <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '4px' }}>Taxa de entrega ({currencySymbol})</label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-[#7A6E80] font-bold">{currencySymbol}</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={deliveryFeeInput}
                          onChange={(e) => setDeliveryFeeInput(e.target.value)}
                          placeholder="0,00"
                          style={{ width: '100%', border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '10px 12px 10px 34px', fontSize: '13px', background: '#FAF7FA' }}
                        />
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '13px 0' }}>
                    <span style={{ fontSize: '14px', fontWeight: 600 }}>Adicionais (flores, velas, topos)</span>
                    <div style={{ display: 'flex', background: '#F1ECF2', borderRadius: '9px', padding: '3px' }}>
                      <button
                        type="button"
                        onClick={() => handleToggleAddons(false)}
                        style={{ padding: '7px 14px', borderRadius: '7px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', border: 'none', background: !hasAddons ? '#3A2350' : 'transparent', color: !hasAddons ? '#fff' : '#7A6E80' }}
                      >
                        Não
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleAddons(true)}
                        style={{ padding: '7px 14px', borderRadius: '7px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', border: 'none', background: hasAddons ? '#3A2350' : 'transparent', color: hasAddons ? '#fff' : '#7A6E80' }}
                      >
                        Sim
                      </button>
                    </div>
                  </div>

                  {hasAddons && (
                    <div className="pb-3 space-y-2.5">
                      {addons.map((addon, index) => (
                        <div key={addon.id} style={{ background: '#FAF7FA', border: '1px solid rgba(58,35,80,0.1)', borderRadius: '12px', padding: '10px' }} className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span style={{ fontSize: '12px', fontWeight: 700, color: '#6E3F72' }}>🌸 Adicional #{index + 1}</span>
                            {addons.length > 1 && (
                              <button type="button" onClick={() => handleRemoveAddonItem(addon.id)} className="p-1 text-slate-400 hover:text-rose-600 transition rounded-lg">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '3px' }}>Descrição</label>
                              <input
                                type="text"
                                value={addon.description}
                                onChange={(e) => handleUpdateAddon(addon.id, 'description', e.target.value)}
                                placeholder="Ex: Topo em acrílico"
                                style={{ width: '100%', border: '1px solid rgba(58,35,80,0.14)', borderRadius: '9px', padding: '8px', fontSize: '12px', background: '#fff' }}
                              />
                            </div>
                            <div>
                              <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '3px' }}>Valor ({currencySymbol})</label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={addon.value}
                                onChange={(e) => handleUpdateAddon(addon.id, 'value', e.target.value)}
                                placeholder="0,00"
                                style={{ width: '100%', border: '1px solid rgba(58,35,80,0.14)', borderRadius: '9px', padding: '8px', fontSize: '12px', background: '#fff' }}
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={handleAddAddonItem}
                        style={{ width: '100%', padding: '8px 12px', background: '#fff', color: '#6E3F72', fontWeight: 700, fontSize: '12px', borderRadius: '10px', border: '1px dashed rgba(110,63,114,0.4)', cursor: 'pointer' }}
                      >
                        + Adicionar outro adicional
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* PASSO 3 — PAGAMENTO */}
              <div data-step={3} style={{ display: pedidoFormStep === 3 ? 'flex' : 'none', flexDirection: 'column', gap: '14px' }}>
                <div style={{ background: '#fff', borderRadius: '16px', boxShadow: '0 8px 20px rgba(58,35,80,0.09)', padding: '18px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  <div>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '8px' }}>Status do pagamento *</label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: '8px' }}>
                      <button
                        type="button"
                        onClick={() => setPaymentStatus('pendente')}
                        className={`py-2.5 px-1 rounded-xl text-[11px] font-bold border transition-all text-center flex items-center justify-center whitespace-nowrap ${
                          paymentStatus === 'pendente'
                            ? 'bg-amber-500 text-white border-amber-500 shadow-card'
                            : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        <span>⏳ Pendente</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentStatus('sinal')}
                        className={`py-2.5 px-1 rounded-xl text-[11px] font-bold border transition-all text-center flex items-center justify-center whitespace-nowrap ${
                          paymentStatus === 'sinal'
                            ? 'bg-[#A85E86] text-white border-[#A85E86] shadow-card'
                            : 'bg-[#FBEFF2] text-[#6E3F72] border-[#F5B9C6] hover:bg-[#F8E1E7]'
                        }`}
                      >
                        <span>💰 Sinal pago</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentStatus('pago')}
                        className={`py-2.5 px-1 rounded-xl text-[11px] font-bold border transition-all text-center flex items-center justify-center whitespace-nowrap ${
                          paymentStatus === 'pago'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-card'
                            : 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        <span>✅ Pago</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '8px' }}>Forma de pagamento *</label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '8px' }}>
                      {(currency === 'USD' ? [
                        { id: 'zelle', label: '⚡ Zelle' },
                        { id: 'pix', label: '💸 Pix' },
                        { id: 'cash', label: '💵 Cash (dinheiro)' },
                      ] : [
                        { id: 'pix', label: '💸 Pix' },
                        { id: 'cash', label: '💵 Dinheiro' },
                        { id: 'zelle', label: '⚡ Zelle' },
                      ]).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setPaymentMethod(item.id as PaymentMethod)}
                          className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all text-left flex items-center justify-between ${
                            paymentMethod === item.id
                              ? 'bg-emerald-500 text-white border-emerald-500 shadow-card'
                              : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-neutral-100'
                          }`}
                        >
                          <span>{item.label}</span>
                          {paymentMethod === item.id && <Check className="w-3.5 h-3.5" />}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'block', marginBottom: '6px' }}>Observações / anotações do cliente</label>
                    <textarea
                      rows={3}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Ex: entregar às 15h, sem glacê no topo…"
                      style={{ width: '100%', border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '12px', fontSize: '14px', background: '#FAF7FA', resize: 'none', lineHeight: 1.5 }}
                    />
                  </div>

                  {/* So em "Sinal pago": e o quanto ja entrou; o resto fica para a entrega. */}
                  {paymentStatus === 'sinal' && (
                    <div>
                      <label style={{ fontSize: '12px', fontWeight: 600, color: '#7A6E80', display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                        <span>Valor do sinal / entrada *</span>
                        {/* O limite e o total do pedido. Antes lia `totalValue`, que so os
                            lancamentos que nao sao venda preenchem: no pedido aparecia
                            sempre "-" e a entrada nao tinha limite nenhum. */}
                        <span style={{ fontSize: '12px', fontWeight: 500, color: '#A096A6' }}>{grandTotalSalePrice > 0 ? `Máx: ${formatMoney(grandTotalSalePrice)}` : '-'}</span>
                      </label>
                      <div className="relative">
                        {/* Mesmo prefixo da "Taxa de entrega": cinza, 13px, com folga
                            antes do numero. Antes era verde e em 18px, e o "R$"
                            ficava por baixo do valor digitado. A folga da direita
                            e menor para o texto de exemplo caber a 360px. */}
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-[#7A6E80] font-bold">{currencySymbol}</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="Quanto a cliente já pagou"
                          value={signalValue}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === '') {
                              setSignalValue(val);
                            } else if (grandTotalSalePrice > 0) {
                              const numVal = parseNumeroDigitado(val);
                              const totalNum = Math.round(grandTotalSalePrice * 100) / 100;
                              if (numVal <= totalNum) setSignalValue(val);
                            } else {
                              setSignalValue(val);
                            }
                          }}
                          style={{ width: '100%', border: '1px solid rgba(58,35,80,0.14)', borderRadius: '10px', padding: '12px 8px 12px 34px', fontSize: '15px', background: '#FAF7FA' }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div style={{ background: '#fff', borderRadius: '16px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px', boxShadow: '0 8px 20px rgba(58,35,80,0.09)' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '10px' }}>
                    <div>
                      <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.16em', textTransform: 'uppercase', color: '#7A6E80', display: 'block' }}>
                        Total do pedido
                      </span>
                      <span style={{ fontFamily: "'Instrument Serif', serif", fontSize: '32px', lineHeight: 1, color: '#3A2350' }}>
                        {formatMoney(grandTotalSalePrice)}
                      </span>
                    </div>
                    <div style={{ textAlign: 'right', fontSize: '12px', color: '#7A6E80' }}>
                      <div>{orderItems.length} {orderItems.length === 1 ? 'item' : 'itens'} no pedido</div>
                      {hasDelivery && deliveryFee > 0 && <div>+ Entrega: {formatMoney(deliveryFee)}</div>}
                      {totalAddonsValue > 0 && <div>+ Adic.: {formatMoney(totalAddonsValue)}</div>}
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '8px' }}>
                    <div style={{ background: '#F6F2F5', borderRadius: '10px', padding: '9px 11px' }}>
                      <span style={{ fontSize: '12px', color: '#7A6E80', display: 'block' }}>Reposição</span>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#3A2350' }}>{formatMoney(custoReposicaoDoPedido)}</span>
                    </div>
                    <div style={{ background: '#F6F2F5', borderRadius: '10px', padding: '9px 11px' }}>
                      <span style={{ fontSize: '12px', color: '#7A6E80', display: 'block' }}>Mão de obra</span>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#3A2350' }}>{formatMoney(custoMaoDeObraDoPedido)}</span>
                    </div>
                    <div style={{ background: '#F6F2F5', borderRadius: '10px', padding: '9px 11px' }}>
                      <span style={{ fontSize: '12px', color: '#7A6E80', display: 'block' }}>Despesas</span>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#3A2350' }}>{formatMoney(custoOperacionalDoPedido)}</span>
                    </div>
                    <div style={{ background: '#F6F2F5', borderRadius: '10px', padding: '9px 11px' }}>
                      <span style={{ fontSize: '12px', color: '#7A6E80', display: 'block' }}>Investimento</span>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#3A2350' }}>{formatMoney(custoInvestimentoDoPedido)}</span>
                    </div>
                  </div>
                  {custosGravadosDoPedido && (
                    <div style={{ fontSize: '12px', color: '#7A6E80', marginTop: '8px', lineHeight: 1.4 }}>
                      Custos do dia em que o pedido foi lançado. Os valores por item acima usam os preços de hoje.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ============================================== */}
          {/* NON-SALE GENERIC FORM (type !== 'venda')       */}
          {/* ============================================== */}
          {type !== 'venda' && NOVO_REGISTRO_REDESIGN_HABILITADO && (
            <div className="space-y-4">
              {/* Atalhos Rapidos */}
              <div>
                <label className="block text-xs font-bold mb-1.5" style={{ color: '#7A6E80', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                  Atalhos Rápidos
                </label>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {getPresetsForCurrentType().map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className="whitespace-nowrap active:scale-95 transition-all"
                      style={{ padding: '7px 12px', borderRadius: '10px', background: 'transparent', border: '1px solid #E6E1DB', color: '#6E3F72', fontSize: '12px', fontWeight: 700 }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = '#F6F2F5'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                    >
                      + {preset.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Descricao */}
              <div>
                <label className="block text-xs font-bold mb-1" style={{ color: '#3A2350' }}>
                  Descrição do Item <span style={{ color: '#C4626F' }}>*</span>
                </label>
                <input
                  id="despesa-descricao"
                  type="text"
                  required
                  placeholder={
                    type === 'reposicao'
                      ? 'Ex: Farinha de Trigo 5kg'
                      : type === 'maodeobra'
                      ? 'Ex: Diária de Ajudante'
                      : 'Ex: Conta de Luz / Batedeira'
                  }
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    if (invalidFieldId === 'despesa-descricao') setInvalidFieldId(null);
                  }}
                  className="w-full focus:outline-none"
                  style={{ padding: '11px 14px', fontSize: '14px', background: '#fff', border: '1px solid #E6E1DB', borderRadius: '10px', color: '#241B2B', fontWeight: 600 }}
                />
                {invalidFieldId === 'despesa-descricao' && <FieldValidationError />}
              </div>

              {/* Quantidade e Valor Unitario */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold mb-1" style={{ color: '#3A2350' }}>
                    Quantidade
                  </label>
                  <div className="flex items-center justify-between gap-2" style={{ padding: '4px', border: '1px solid #E6E1DB', borderRadius: '10px', background: '#fff' }}>
                    <button
                      type="button"
                      onClick={() => handleQuantityChange(quantity - 1)}
                      className="flex items-center justify-center transition-all active:scale-95"
                      style={{ width: '32px', height: '32px', border: 'none', borderRadius: '8px', background: '#F6F2F5', color: '#3A2350' }}
                    >
                      <Minus className="w-3.5 h-3.5" strokeWidth={2.4} />
                    </button>
                    <input
                      type="number"
                      min="1"
                      value={quantity}
                      onChange={(e) => handleQuantityChange(parseInt(e.target.value) || 1)}
                      className="w-full text-center bg-transparent focus:outline-none"
                      style={{ fontSize: '16px', fontWeight: 700, color: '#241B2B' }}
                    />
                    <button
                      type="button"
                      onClick={() => handleQuantityChange(quantity + 1)}
                      className="flex items-center justify-center transition-all active:scale-95"
                      style={{ width: '32px', height: '32px', border: 'none', borderRadius: '8px', background: '#F6F2F5', color: '#3A2350' }}
                    >
                      <Plus className="w-3.5 h-3.5" strokeWidth={2.4} />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold mb-1" style={{ color: '#3A2350' }}>
                    Valor Unitário ({currencySymbol})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={unitValue}
                    onChange={(e) => handleUnitValueChange(e.target.value)}
                    className="w-full focus:outline-none"
                    style={{ padding: '11px 14px', fontSize: '14px', background: '#fff', border: '1px solid #E6E1DB', borderRadius: '10px', color: '#241B2B', fontWeight: 600 }}
                  />
                </div>
              </div>

              {/* Valor Total */}
              <div>
                <div className="flex items-baseline justify-between mb-1">
                  <label className="text-xs font-bold" style={{ color: '#3A2350' }}>
                    Valor Total ({currencySymbol}) <span style={{ color: '#C4626F' }}>*</span>
                  </label>
                  <span className="text-[12px] font-medium" style={{ color: '#6E3F72' }}>Auto-calculado</span>
                </div>
                <div className="flex items-center gap-2.5" style={{ padding: '14px 16px', borderRadius: '12px', background: '#F3E9F3' }}>
                  <span className="font-serif-display" style={{ fontSize: '18px', fontWeight: 700, color: '#6E3F72' }}>{currencySymbol}</span>
                  <input
                    id="despesa-valor-total"
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="0,00"
                    value={totalValue}
                    onChange={(e) => {
                      handleTotalValueChange(e.target.value);
                      if (invalidFieldId === 'despesa-valor-total') setInvalidFieldId(null);
                    }}
                    className="w-full font-serif-display bg-transparent focus:outline-none"
                    style={{ fontSize: '32px', fontWeight: 700, lineHeight: 1.2, letterSpacing: '-0.5px', color: '#3A2350' }}
                  />
                </div>
                {invalidFieldId === 'despesa-valor-total' && <FieldValidationError />}
              </div>

              {/* Data */}
              <div>
                <label className="block text-xs font-bold mb-1" style={{ color: '#3A2350' }}>
                  Data do Lançamento
                </label>
                <CampoData
                  id="despesa-data"
                  required
                  value={date}
                  onChange={(v) => {
                    setDate(v);
                    if (invalidFieldId === 'despesa-data') setInvalidFieldId(null);
                  }}
                  className="w-full focus:outline-none"
                  style={{ padding: '11px 14px', fontSize: '14px', background: '#fff', border: '1px solid #E6E1DB', borderRadius: '10px', color: '#241B2B', fontWeight: 600 }}
                />
                {invalidFieldId === 'despesa-data' && <FieldValidationError />}
              </div>

              {/* Campos especificos */}
              {type === 'reposicao' && (
                <div>
                  <label className="block text-xs font-bold mb-1" style={{ color: '#3A2350' }}>
                    Fornecedor / Loja (Opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Atacadão, Mercado Central, Embalagens & Cia"
                    value={supplier}
                    onChange={(e) => setSupplier(capitalizeFirstLetter(e.target.value))}
                    className="w-full focus:outline-none"
                    style={{ padding: '11px 14px', fontSize: '14px', background: '#fff', border: '1px solid #E6E1DB', borderRadius: '10px', color: '#241B2B', fontWeight: 600 }}
                  />
                </div>
              )}

              {type === 'maodeobra' && (
                <div>
                  <label className="block text-xs font-bold mb-1.5" style={{ color: '#3A2350' }}>
                    Período de Referência
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'diaria', label: 'Diária' },
                      { id: 'semanal', label: 'Semanal' },
                      { id: 'mensal', label: 'Mensal' },
                      { id: 'encomenda', label: 'Por Encomenda' },
                    ].map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setLaborPeriod(item.id as LaborPeriod)}
                        className="transition-all"
                        style={
                          laborPeriod === item.id
                            ? { padding: '9px 12px', borderRadius: '10px', border: 'none', fontSize: '12px', fontWeight: 700, background: '#3A2350', color: '#fff', boxShadow: '0 6px 14px rgba(58,35,80,.25)' }
                            : { padding: '9px 12px', borderRadius: '10px', border: 'none', fontSize: '12px', fontWeight: 700, background: 'transparent', color: '#6E3F72' }
                        }
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(type === 'custo' || type === 'investimento') && (
                <div>
                  <label className="block text-xs font-bold mb-1.5" style={{ color: '#3A2350' }}>
                    Categoria de Despesa
                  </label>
                  <div className="grid grid-cols-3 gap-1.5" style={{ padding: '4px', borderRadius: '12px', background: '#F6F2F5' }}>
                    {[
                      { id: 'fixo', label: 'Custo Fixo 🏢' },
                      { id: 'variavel', label: 'Custo Variável ⚡' },
                      { id: 'investimento', label: 'Investimento 🚀' },
                    ].map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          const c = item.id as CostCategory;
                          setCostCategory(c);
                          if (c === 'investimento') setType('investimento');
                          else setType('custo');
                        }}
                        className="text-center transition-all"
                        style={
                          costCategory === item.id
                            ? { padding: '9px 6px', border: 'none', borderRadius: '8px', fontSize: '12px', fontWeight: 700, background: '#3A2350', color: '#fff', boxShadow: '0 6px 14px rgba(58,35,80,.25)' }
                            : { padding: '9px 6px', border: 'none', borderRadius: '8px', fontSize: '12px', fontWeight: 700, background: 'transparent', color: '#6E3F72' }
                        }
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {type !== 'venda' && !NOVO_REGISTRO_REDESIGN_HABILITADO && (
            <div className="space-y-4">
              {/* Quick Bakery Presets */}
              <div>
                <label className="block text-xs font-bold text-neutral-600 mb-1.5 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  Atalhos Rápidos de Confeitaria:
                </label>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {getPresetsForCurrentType().map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className="px-3 py-1.5 rounded-xl bg-pink-50 hover:bg-pink-100 border border-[#E6E1DB]/80 text-pink-800 text-xs font-semibold whitespace-nowrap active:scale-95 transition-all"
                    >
                      + {preset.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Description */}
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">
                  Descrição / Nome do Item ou Produto *
                </label>
                <input
                  type="text"
                  required
                  placeholder={
                    type === 'reposicao'
                      ? 'Ex: Farinha de Trigo 5kg'
                      : type === 'maodeobra'
                      ? 'Ex: Diária de Ajudante'
                      : 'Ex: Conta de Luz / Batedeira'
                  }
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3.5 py-3 text-sm bg-neutral-50 border border-neutral-300 rounded-lg text-neutral-800 font-medium focus:outline-none focus:ring-2 focus:ring-pink-400 focus:bg-white"
                />
              </div>

              {/* Quantity & Values Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Quantity Counter */}
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">
                    Quantidade
                  </label>
                  <div className="flex items-center bg-neutral-100 border border-neutral-300 rounded-lg overflow-hidden p-1">
                    <button
                      type="button"
                      onClick={() => handleQuantityChange(quantity - 1)}
                      className="w-10 h-10 rounded-xl bg-white text-neutral-700 flex items-center justify-center font-bold hover:bg-neutral-200 active:scale-95 transition-all"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      type="number"
                      min="1"
                      value={quantity}
                      onChange={(e) => handleQuantityChange(parseInt(e.target.value) || 1)}
                      className="w-full text-center font-bold text-base bg-transparent focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleQuantityChange(quantity + 1)}
                      className="w-10 h-10 rounded-xl bg-white text-neutral-700 flex items-center justify-center font-bold hover:bg-neutral-200 active:scale-95 transition-all"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Unit Value */}
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">
                    Valor Unitário ({currencySymbol})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={unitValue}
                    onChange={(e) => handleUnitValueChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-neutral-50 border border-neutral-300 rounded-lg text-neutral-800 font-semibold focus:outline-none focus:ring-2 focus:ring-pink-400 focus:bg-white"
                  />
                </div>
              </div>

              {/* Total Value */}
              <div>
                <label className="block text-xs font-bold text-neutral-800 mb-1 flex items-center justify-between">
                  <span>Valor Total ({currencySymbol}) *</span>
                  <span className="text-[12px] font-medium text-neutral-500">Auto-calculado</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-pink-600 text-lg">
                    {currencySymbol}
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="0,00"
                    value={totalValue}
                    onChange={(e) => handleTotalValueChange(e.target.value)}
                    className="w-full pl-9 pr-3.5 py-3 text-lg font-extrabold bg-pink-50/50 border-2 border-[#E6E1DB] rounded-lg text-neutral-900 focus:outline-none focus:ring-2 focus:ring-pink-400 focus:bg-white"
                  />
                </div>
              </div>

              {/* Date Picker */}
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">
                  Data do Lançamento
                </label>
                <CampoData
                  required
                  value={date}
                  onChange={setDate}
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-300 rounded-lg text-sm font-medium text-neutral-800 focus:outline-none focus:ring-2 focus:ring-pink-400"
                />
              </div>

              {/* Specific Optional Fields */}
              {type === 'reposicao' && (
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">
                    Fornecedor / Loja (Opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Atacadão, Mercado Central, Embalagens & Cia"
                    value={supplier}
                    onChange={(e) => setSupplier(capitalizeFirstLetter(e.target.value))}
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-300 rounded-lg text-sm font-medium text-neutral-800 focus:outline-none focus:ring-2 focus:ring-pink-400"
                  />
                </div>
              )}

              {type === 'maodeobra' && (
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                    Período de Referência
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'diaria', label: 'Diária' },
                      { id: 'semanal', label: 'Semanal' },
                      { id: 'mensal', label: 'Mensal' },
                      { id: 'encomenda', label: 'Por Encomenda' },
                    ].map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setLaborPeriod(item.id as LaborPeriod)}
                        className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                          laborPeriod === item.id
                            ? 'bg-purple-600 text-white border-purple-600 shadow-card'
                            : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-neutral-100'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(type === 'custo' || type === 'investimento') && (
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                    Categoria de Despesa
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { id: 'fixo', label: 'Custo Fixo 🏢' },
                      { id: 'variavel', label: 'Custo Variável ⚡' },
                      { id: 'investimento', label: 'Investimento 🚀' },
                    ].map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          const c = item.id as CostCategory;
                          setCostCategory(c);
                          if (c === 'investimento') setType('investimento');
                          else setType('custo');
                        }}
                        className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-all text-center ${
                          costCategory === item.id
                            ? 'bg-rose-500 text-white border-rose-500 shadow-card'
                            : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-neutral-100'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Submit Button (demais tipos de lancamento — venda usa o footer fixo abaixo) */}
          {type !== 'venda' && (
            <div className="pt-2">
              <button
                type="submit"
                disabled={isSaving}
                className={NOVO_REGISTRO_REDESIGN_HABILITADO ? 'w-full transition-all active:scale-98 flex items-center justify-center gap-2' : `w-full py-4 rounded-lg text-white font-brand text-base font-bold shadow-highlight shadow-pink-200 active:scale-98 transition-all flex items-center justify-center gap-2 ${
                  isSaving
                    ? 'bg-gradient-to-r from-pink-400 to-rose-400 opacity-75 cursor-not-allowed'
                    : 'bg-gradient-to-r from-pink-500 to-rose-500 hover:from-pink-600 hover:to-rose-600'
                }`}
                style={NOVO_REGISTRO_REDESIGN_HABILITADO ? {
                  padding: '14px 20px',
                  borderRadius: '12px',
                  border: 'none',
                  color: '#fff',
                  fontSize: '15px',
                  fontWeight: 700,
                  cursor: isSaving ? 'not-allowed' : 'pointer',
                  background: '#3A2350',
                  boxShadow: '0 10px 20px rgba(58,35,80,.3)',
                  opacity: isSaving ? 0.75 : 1,
                } : undefined}
                onMouseEnter={NOVO_REGISTRO_REDESIGN_HABILITADO ? (e) => { if (!isSaving) e.currentTarget.style.background = '#6E3F72'; } : undefined}
                onMouseLeave={NOVO_REGISTRO_REDESIGN_HABILITADO ? (e) => { e.currentTarget.style.background = '#3A2350'; } : undefined}
              >
                {isSaving ? (
                  <>
                    <div className="animate-spin w-5 h-5 border-2 border-white border-t-transparent rounded-full" />
                    Salvando...
                  </>
                ) : (
                  <>
                    <Check className="w-5 h-5 stroke-[2.5]" />
                    {editingTransaction ? 'Salvar Alterações' : 'Confirmar e Gravar'}
                  </>
                )}
              </button>
            </div>
          )}
        </form>

        {/* Footer fixo do formulario em 3 passos — fora da area de scroll,
            mesmo padrao ja usado em Ficha Tecnica. O botao de submit final
            referencia o form pelo id (form="pedido-form") mesmo estando fora
            dele. */}
        {type === 'venda' && (
          <div style={{ background: '#fff', borderTop: '1px solid rgba(58,35,80,0.08)', padding: '14px 16px 18px', display: 'flex', gap: '10px', alignItems: 'center', justifyContent: 'space-between', boxShadow: '0 -8px 24px rgba(58,35,80,0.07)' }} className="flex-shrink-0">
            <button
              type="button"
              onClick={() => (pedidoFormStep === 1 ? onClose() : setPedidoFormStep((s) => (s - 1) as 1 | 2 | 3))}
              style={{ padding: '14px 18px', borderRadius: '11px', border: '1px solid rgba(58,35,80,0.16)', fontSize: '14px', fontWeight: 600, color: '#3A2350', background: 'none', cursor: 'pointer' }}
            >
              {pedidoFormStep === 1 ? 'Cancelar' : 'Voltar'}
            </button>
            {pedidoFormStep < 3 ? (
              <button
                key="pedido-continuar"
                type="button"
                onClick={() => {
                  if (pedidoStepChangeIsFresh()) return;
                  setPedidoFormStep((s) => (s + 1) as 1 | 2 | 3);
                }}
                style={{ flex: 1, textAlign: 'center', padding: '14px 20px', borderRadius: '11px', background: '#3A2350', color: '#fff', fontSize: '14px', fontWeight: 600, cursor: 'pointer', border: 'none', boxShadow: '0 10px 20px rgba(58,35,80,0.3)' }}
                onMouseEnter={(e) => { e.currentTarget.style.background = '#6E3F72'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = '#3A2350'; }}
              >
                Continuar
              </button>
            ) : (
              <button
                key="pedido-confirmar"
                type="submit"
                form="pedido-form"
                disabled={isSaving}
                style={{ flex: 1, textAlign: 'center', padding: '14px 20px', borderRadius: '11px', background: '#3A2350', color: '#fff', fontSize: '14px', fontWeight: 600, cursor: isSaving ? 'not-allowed' : 'pointer', border: 'none', boxShadow: '0 10px 20px rgba(58,35,80,0.3)', opacity: isSaving ? 0.75 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                onMouseEnter={(e) => { if (!isSaving) e.currentTarget.style.background = '#6E3F72'; }}
                onMouseLeave={(e) => { if (!isSaving) e.currentTarget.style.background = '#3A2350'; }}
                onClick={(e) => {
                  if (pedidoStepChangeIsFresh()) {
                    e.preventDefault();
                    return;
                  }
                  // Validacao real (checkValidity + achar o campo invalido)
                  // agora mora no topo de handleSubmit — cobre este botao e o
                  // "Confirmar e Gravar" dos demais tipos com a mesma logica.
                }}
              >
                {isSaving ? (
                  <>
                    <div className="animate-spin w-4 h-4 border-2 border-white border-t-transparent rounded-full" />
                    Salvando...
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4 stroke-[2.5]" />
                    {editingTransaction ? 'Salvar alterações' : 'Confirmar e gravar'}
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Success Toast */}
      {showSuccessToast && (
        <div className="fixed bottom-4 left-4 right-4 sm:bottom-8 sm:right-8 sm:left-auto app-col-fixed bg-green-500 text-white px-4 py-3 rounded-lg shadow-lg animate-slideUp flex items-center gap-2 max-w-sm">
          <Check className="w-5 h-5" />
          <span className="font-bold">{editingTransaction ? 'Alterações salvas!' : 'Pedido gravado com sucesso!'}</span>
        </div>
      )}

      {showPdfQuoteModal && (
        <QuotePdfModal
          transaction={{
            type: 'venda',
            // Le de `orderItems` para a quantidade e do breakdown para nome e
            // tamanho. Antes lia `quantity`, `productName` e `slices` do
            // breakdown, que nunca teve nenhum dos tres — a folha de orcamento
            // saia com "undefinedx undefined (undefined fatias)".
            description:
              orderItems
                .map((item, idx) => {
                  const bd = itemsBreakdownList[idx];
                  const prefixo = item.quantity > 1 ? `${item.quantity}x ` : '';
                  return bd.tamanhoLabel
                    ? `${prefixo}${bd.name} (${bd.tamanhoLabel})`
                    : `${prefixo}${bd.name}`;
                })
                .filter((linha) => linha.trim())
                .join(' + ') || 'Pedido de Bolo / Doces',
            customerName: customerName.trim() || 'Cliente',
            customerPhone: customerPhone.trim(),
            eventDate,
            deliveryAddress,
            observations,
            quantity: orderItems.reduce((acc, i) => acc + i.quantity, 0),
            unitValue: grandTotalSalePrice,
            totalValue: grandTotalSalePrice,
            date,
            paymentMethod,
            paymentStatus: statusParaGravar,
            notes,
          }}
          onClose={() => setShowPdfQuoteModal(false)}
        />
      )}

      {/* Pergunta "o total vai mudar", no layout das confirmacoes do app (a mesma
          da agenda: "Gostaria de lancar um pedido para...?"). Clicar fora =
          Cancelar. */}
      {mudancaDeTotal && (
        <div
          className="fixed inset-0 bg-black/40 flex items-center justify-center z-[100000] animate-fadeIn"
          onClick={(e) => { e.stopPropagation(); responderMudancaDeTotal(false); }}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="mudanca-total-titulo"
        >
          <div
            className="bg-white rounded-[24px] p-6 space-y-4 w-[90%] max-w-sm"
            onClick={(e) => e.stopPropagation()}
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            <h3 id="mudanca-total-titulo" className="font-serif-display text-lg" style={{ color: '#241B2B' }}>
              O total vai mudar
            </h3>
            <p style={{ color: '#7A6E80', fontSize: '14px', lineHeight: 1.5 }}>
              O total deste pedido vai mudar de{' '}
              <strong style={{ color: '#241B2B' }}>{formatMoney(mudancaDeTotal.de)}</strong> para{' '}
              <strong style={{ color: '#241B2B' }}>{formatMoney(mudancaDeTotal.para)}</strong>. Quer salvar assim?
            </p>
            <div className="flex gap-2 pt-4">
              <button
                type="button"
                onClick={() => responderMudancaDeTotal(false)}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold"
                style={{ background: '#F6F2F5', color: '#241B2B', minHeight: '44px' }}
              >
                Cancelar
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => responderMudancaDeTotal(true)}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold text-white"
                style={{ background: 'linear-gradient(135deg, #6E3F72 0%, #3A2350 100%)', minHeight: '44px' }}
              >
                Salvar assim
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};

