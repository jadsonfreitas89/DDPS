import jsPDF from 'jspdf';
import { DDPSStatus, DDS, Participante, CarteiraDDPS } from '../types';
import { api } from '../services/api';
import { formatarDataApenas, formatarHoraApenas } from './dateFormatter';
import { getSundayOfWeek, getSemanaId, getSemanaNumero, pertenceASemana } from './weekUtils';
import { sanitizeMotivoAusencia } from './absenceUtils';
import { formatarHorarioExibicao } from './durationUtils';
import { filtrarDDSPorCarteira, normalizarCarteira, slugCarteira } from './carteiraUtils';

export interface DiaSemanaConfig {
  nome: string;
  diaCurto: string;
  chave: string;
  numero: number; // 0 = Dom, 1 = Seg, 2 = Ter, 3 = Qua, 4 = Qui, 5 = Sex, 6 = Sáb
}

export const DIAS_DA_SEMANA_ORDEM_OFICIAL: DiaSemanaConfig[] = [
  { nome: 'DOMINGO', diaCurto: 'DOMINGO', chave: 'domingo', numero: 0 },
  { nome: 'SEGUNDA-FEIRA', diaCurto: 'SEGUNDA - FEIRA', chave: 'segunda', numero: 1 },
  { nome: 'TERÇA-FEIRA', diaCurto: 'TERÇA - FEIRA', chave: 'terca', numero: 2 },
  { nome: 'QUARTA-FEIRA', diaCurto: 'QUARTA - FEIRA', chave: 'quarta', numero: 3 },
  { nome: 'QUINTA-FEIRA', diaCurto: 'QUINTA - FEIRA', chave: 'quinta', numero: 4 },
  { nome: 'SEXTA-FEIRA', diaCurto: 'SEXTA - FEIRA', chave: 'sexta', numero: 5 },
  { nome: 'SÁBADO', diaCurto: 'SÁBADO', chave: 'sabado', numero: 6 }
];

function parseDataUniversal(val?: string | number): Date | null {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'number') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  const str = String(val).trim();
  // Formato ISO
  if (str.includes('T')) {
    const d = new Date(str);
    return isNaN(d.getTime()) ? null : d;
  }
  // Formato AAAA-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const parts = str.substring(0, 10).split('-');
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }
  // Formato DD/MM/AAAA
  if (/^\d{2}\/\d{2}\/\d{4}/.test(str)) {
    const parts = str.substring(0, 10).split('/');
    const d = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]), 12, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

function formatDDMMAAAA(d: Date): string {
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const ano = d.getFullYear();
  return `${dia}/${mes}/${ano}`;
}

export function obterIntervaloSemana(
  status: DDPSStatus | null,
  ddsSemana: DDS[]
): {
  dataInicioStr: string;
  dataFimStr: string;
  semanaNum?: number | string;
  datasDias: string[];
} {
  let refDate: Date | null = null;

  // 1. Procura em ddsSemana
  for (const d of ddsSemana) {
    if (d.data) {
      const dt = parseDataUniversal(d.data);
      if (dt) {
        refDate = dt;
        break;
      }
    }
  }

  // 2. Procura no status
  if (!refDate && status?.data) {
    const dt = parseDataUniversal(status.data);
    if (dt) refDate = dt;
  }

  if (!refDate && status?.timestamp) {
    const dt = parseDataUniversal(status.timestamp);
    if (dt) refDate = dt;
  }

  // 3. Fallback para data atual
  if (!refDate) {
    refDate = new Date();
  }

  // Calcula o Domingo da semana correspondente (ordem da folha: Dom a Sáb)
  const sunday = getSundayOfWeek(refDate);

  const datasDias: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(sunday);
    d.setDate(sunday.getDate() + i);
    datasDias.push(formatDDMMAAAA(d));
  }

  const dataInicioStr = datasDias[0]; // Domingo
  const dataFimStr = datasDias[6]; // Sábado

  return {
    dataInicioStr,
    dataFimStr,
    semanaNum: status?.semana || getSemanaNumero(sunday),
    datasDias
  };
}

function normalizarTexto(val?: string | number): string {
  if (val === undefined || val === null) return '';
  return String(val)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/-feira/g, '')
    .replace(/\s+/g, '');
}

export interface DayDDSData {
  dia: DiaSemanaConfig;
  dds?: DDS;
  participantes: Participante[];
}

export interface CumulativeParticipant {
  idFuncionario?: string;
  nome: string;
  cargo?: string;
  primeiroDiaIndex: number;
  dias: {
    [diaIndex: number]: {
      emociograma?: string; // 'BOM' | 'REGULAR' | 'RUIM'
      assinatura?: string;
      presente: boolean;
      ausente?: boolean;
      motivoAusencia?: string;
    };
  };
}

/**
 * Organiza e acumula os dados dos DDS da semana de Segunda a Domingo (7 dias)
 */
export async function carregarDadosSemanaAcumulados(
  ddsSemana: DDS[]
): Promise<{
  diasMapeados: DayDDSData[];
  participantesAcumulados: CumulativeParticipant[];
}> {
  const t1 = performance.now();
  console.log('[PERF PDF] T1: Chamada backend iniciada');

  let funcionariosAtivos: any[] = [];
  let allDDS: Array<DDS & { participantes?: Participante[] }> = [];

  const semanaId = ddsSemana.find((d) => d.semanaId)?.semanaId || '';
  const ddsIds = ddsSemana.map((d) => d.idDDS).filter(Boolean);

  let usouAgregado = false;

  try {
    const resAgregado = await api.obterDadosSemanaPDF(semanaId, ddsIds);
    const t2 = performance.now();
    console.log(`[PERF PDF] T2/T3: Leitura e montagem dos dados no backend concluída em ${(t2 - t1).toFixed(2)}ms`);

    if (resAgregado && resAgregado.sucesso && Array.isArray(resAgregado.dds) && resAgregado.dds.length > 0) {
      usouAgregado = true;
      if (Array.isArray(resAgregado.funcionarios)) {
        funcionariosAtivos = resAgregado.funcionarios.filter((f) => f.ativo !== false);
      }
      allDDS = resAgregado.dds;
    }
  } catch (errAgregado) {
    console.warn('[PDF] Chamada agregada obterDadosSemanaPDF falhou, usando fallback:', errAgregado);
  }

  const t4 = performance.now();
  console.log(`[PERF PDF] T4: Resposta recebida e processada pelo frontend (${(t4 - t1).toFixed(2)}ms)`);

  // Fallback caso a chamada agregada não retorne dados
  if (!usouAgregado) {
    try {
      const list = await api.getFuncionarios(false);
      if (Array.isArray(list)) {
        funcionariosAtivos = list.filter((f) => f.ativo !== false);
      }
    } catch (err) {
      console.warn('[PDF] Erro ao buscar colaboradores ativos da API:', err);
    }

    allDDS = [...ddsSemana];
    try {
      const serverList = await api.listarDDS();
      if (Array.isArray(serverList) && serverList.length > 0) {
        const map = new Map<string, DDS>();
        allDDS.forEach((d) => map.set(d.idDDS, d));
        serverList.forEach((d) => {
          if (!map.has(d.idDDS)) {
            map.set(d.idDDS, d);
          } else {
            const localItem = map.get(d.idDDS);
            map.set(d.idDDS, {
              ...d,
              ...localItem,
              local: (localItem?.local && localItem.local.trim() !== '') ? localItem.local : (d.local || '')
            });
          }
        });
        allDDS = Array.from(map.values());
      }
    } catch (err) {
      console.warn('[PDF] Erro ao sincronizar lista completa de DDS:', err);
    }
  }

  // Ordena os funcionários ativos por nome para manter uma ordem completamente estável
  funcionariosAtivos.sort((a, b) =>
    String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR')
  );

  // 3. Mapeia os 7 dias da semana (SEGUNDA a DOMINGO)
  const diasMapeados: DayDDSData[] = [];

  for (let i = 0; i < DIAS_DA_SEMANA_ORDEM_OFICIAL.length; i++) {
    const dia = DIAS_DA_SEMANA_ORDEM_OFICIAL[i];

    const ddsEncontrado = allDDS.find((d) => {
      if (d.diaSemanaNumero !== undefined && d.diaSemanaNumero !== null && !isNaN(Number(d.diaSemanaNumero))) {
        const num = Number(d.diaSemanaNumero);
        if (num === dia.numero || (dia.numero === 0 && num === 7)) {
          return true;
        }
      }

      if (d.diaSemana) {
        const ddsDiaLimpo = normalizarTexto(d.diaSemana);
        const alvoDiaLimpo = normalizarTexto(dia.nome);
        if (ddsDiaLimpo && alvoDiaLimpo && (ddsDiaLimpo.includes(alvoDiaLimpo) || alvoDiaLimpo.includes(ddsDiaLimpo))) {
          return true;
        }
      }

      if (d.data) {
        try {
          const dt = parseDataUniversal(d.data);
          if (dt) {
            const dayNum = dt.getDay(); // 0 = Dom, 1 = Seg, ..., 6 = Sáb
            if (dayNum === dia.numero) {
              return true;
            }
          }
        } catch {
          // ignora
        }
      }

      return false;
    });

    let participantesDoDia: Participante[] = [];
    let ddsCompletoObj = ddsEncontrado;

    if (ddsEncontrado && ddsEncontrado.idDDS) {
      if (usouAgregado) {
        // Na chamada agregada, participantes e assinaturas já vêm pré-carregados!
        participantesDoDia = ddsEncontrado.participantes || [];
      } else {
        try {
          const result = await api.getDDSCompleto(ddsEncontrado.idDDS);
          if (result && result.sucesso) {
            if (result.dds) {
              ddsCompletoObj = {
                ...ddsEncontrado,
                ...result.dds,
                local: (result.dds.local && result.dds.local.trim() !== '') ? result.dds.local : (ddsEncontrado?.local || '')
              };
            }
            if (Array.isArray(result.participantes)) {
              participantesDoDia = result.participantes;
            }
          }
        } catch (err) {
          console.warn(`[PDF] Erro ao carregar DDSCompleto do dia ${dia.nome}:`, err);
          if (Array.isArray(ddsEncontrado.participantes) && ddsEncontrado.participantes.length > 0) {
            participantesDoDia = ddsEncontrado.participantes;
          } else {
            try {
              participantesDoDia = await api.getParticipantes(ddsEncontrado.idDDS);
            } catch {
              participantesDoDia = [];
            }
          }
        }

        // Garante a busca individualizada da assinatura do encarregado para o ID_DDS do dia
        if (ddsCompletoObj && (!ddsCompletoObj.assinaturaEncarregado || ddsCompletoObj.assinaturaEncarregado.trim() === '')) {
          try {
            const assEnc = await api.buscarAssinaturaEncarregado(ddsEncontrado.idDDS);
            if (assEnc) {
              ddsCompletoObj.assinaturaEncarregado = assEnc;
            }
          } catch {
            // ignora
          }
        }
      }
    }

    diasMapeados.push({
      dia,
      dds: ddsCompletoObj,
      participantes: participantesDoDia
    });
  }

  // 4. Montar a lista COMPLETA de colaboradores mantendo a ordem dos ativos
  const participantesMap = new Map<string, CumulativeParticipant>();

  funcionariosAtivos.forEach((f, idx) => {
    const nomeLimpo = (f.nome || '').trim();
    if (!nomeLimpo) return;

    const idFunc = String(f.id || f.idFuncionario || `FUNC-${idx + 1}`).trim().toUpperCase();

    participantesMap.set(idFunc, {
      idFuncionario: idFunc,
      nome: nomeLimpo,
      cargo: f.cargo || f.funcao || '',
      primeiroDiaIndex: 0,
      dias: {}
    });
  });

  // 5. Vincular a participação e assinatura do colaborador EXCLUSIVAMENTE ao dia/DDS em que ocorreu
  diasMapeados.forEach((diaData, diaIndex) => {
    diaData.participantes.forEach((p) => {
      const nomeLimpo = (p.nome || '').trim();
      if (!nomeLimpo) return;

      const pIdFunc = String(p.idFuncionario || (p as any).id || '').trim().toUpperCase();

      let entry: CumulativeParticipant | undefined;
      if (pIdFunc && participantesMap.has(pIdFunc)) {
        entry = participantesMap.get(pIdFunc);
      } else {
        const normP = normalizarTexto(nomeLimpo);
        for (const item of participantesMap.values()) {
          if (normalizarTexto(item.nome) === normP) {
            entry = item;
            break;
          }
        }
      }

      // Caso haja um colaborador registrado no DDS que não conste na lista de ativos, adiciona à tabela
      if (!entry) {
        const key = pIdFunc || normalizarTexto(nomeLimpo);
        entry = {
          idFuncionario: pIdFunc || key,
          nome: nomeLimpo,
          cargo: p.cargo || '',
          primeiroDiaIndex: diaIndex,
          dias: {}
        };
        participantesMap.set(key, entry);
      }

      const isAusente = p.ausente === true || String(p.ausente || '').toUpperCase() === 'SIM';
      const motivo = isAusente ? (sanitizeMotivoAusencia(p.motivoAusencia) || 'Atestado') : '';

      // Registra para o dia específico (diaIndex)
      const assString = isAusente ? '' : ((p.assinatura && String(p.assinatura).trim() !== '') ? String(p.assinatura) : '');
      console.log(`[DIAGNÓSTICO PDF FRONTEND] Dia ${diaIndex} (${diaData.dia.nome}) | DDS: ${diaData.dds?.idDDS || 'S/ID'} | Func: ${pIdFunc} (${nomeLimpo}) | ASSINATURA RECEBIDA: ${!!p.assinatura}, TAMANHO: ${p.assinatura ? String(p.assinatura).length : 0}`);

      entry.dias[diaIndex] = {
        emociograma: isAusente ? '' : (p.emociograma ? String(p.emociograma).toUpperCase() : 'BOM'),
        assinatura: assString,
        presente: !isAusente,
        ausente: isAusente,
        motivoAusencia: motivo
      };
    });
  });

  const participantesAcumulados = Array.from(participantesMap.values());

  return {
    diasMapeados,
    participantesAcumulados
  };
}

/**
 * Desenha o ícone do emociograma (Verde 🙂, Amarelo 😐, Vermelho 🙁)
 */
function drawEmociogramaIcon(
  doc: jsPDF,
  type: 'BOM' | 'REGULAR' | 'RUIM',
  centerX: number,
  centerY: number,
  radius: number,
  selected: boolean
) {
  let fillColor = [255, 255, 255];
  let strokeColor = [150, 150, 150];
  let faceColor = [80, 80, 80];

  if (type === 'BOM') {
    fillColor = selected ? [134, 239, 172] : [220, 252, 231]; // bg-green
    strokeColor = selected ? [22, 101, 52] : [110, 180, 130];
    faceColor = selected ? [20, 83, 45] : [100, 140, 110];
  } else if (type === 'REGULAR') {
    fillColor = selected ? [253, 224, 71] : [254, 249, 195]; // bg-yellow
    strokeColor = selected ? [161, 98, 7] : [200, 180, 90];
    faceColor = selected ? [113, 63, 18] : [140, 120, 60];
  } else {
    fillColor = selected ? [252, 165, 165] : [254, 226, 226]; // bg-red
    strokeColor = selected ? [185, 28, 28] : [210, 120, 120];
    faceColor = selected ? [127, 29, 29] : [150, 80, 80];
  }

  // Círculo base da face
  doc.setFillColor(fillColor[0], fillColor[1], fillColor[2]);
  doc.setDrawColor(strokeColor[0], strokeColor[1], strokeColor[2]);
  doc.setLineWidth(selected ? 0.35 : 0.15);
  doc.circle(centerX, centerY, radius, 'FD');

  // Olhos
  doc.setFillColor(faceColor[0], faceColor[1], faceColor[2]);
  const eyeOffset = radius * 0.4;
  const eyeRadius = radius * 0.16;
  const eyeY = centerY - radius * 0.2;
  doc.circle(centerX - eyeOffset, eyeY, eyeRadius, 'F');
  doc.circle(centerX + eyeOffset, eyeY, eyeRadius, 'F');

  // Boca
  doc.setDrawColor(faceColor[0], faceColor[1], faceColor[2]);
  doc.setLineWidth(0.2);
  const mouthY = centerY + radius * 0.35;
  const mouthW = radius * 0.45;

  if (type === 'BOM') {
    // Sorriso curvado para cima
    doc.line(centerX - mouthW, mouthY - radius * 0.08, centerX - mouthW * 0.5, mouthY + radius * 0.15);
    doc.line(centerX - mouthW * 0.5, mouthY + radius * 0.15, centerX + mouthW * 0.5, mouthY + radius * 0.15);
    doc.line(centerX + mouthW * 0.5, mouthY + radius * 0.15, centerX + mouthW, mouthY - radius * 0.08);
  } else if (type === 'REGULAR') {
    // Linha reta neutra
    doc.line(centerX - mouthW, mouthY, centerX + mouthW, mouthY);
  } else {
    // Boca curvada para baixo (triste)
    doc.line(centerX - mouthW, mouthY + radius * 0.12, centerX - mouthW * 0.5, mouthY - radius * 0.1);
    doc.line(centerX - mouthW * 0.5, mouthY - radius * 0.1, centerX + mouthW * 0.5, mouthY - radius * 0.1);
    doc.line(centerX + mouthW * 0.5, mouthY - radius * 0.1, centerX + mouthW, mouthY + radius * 0.12);
  }

  // Se selecionado, desenha um pequeno indicador de marcação
  if (selected) {
    doc.setDrawColor(20, 20, 20);
    doc.setLineWidth(0.25);
    doc.rect(centerX - radius - 0.2, centerY - radius - 0.2, radius * 2 + 0.4, radius * 2 + 0.4);
  }
}

/**
 * Gera e realiza o download do PDF da Folha Semanal de DDPS EXATAMENTE conforme a imagem de referência
 */
export async function gerarPDFSemanalDDPS(
  status: DDPSStatus | null,
  ddsSemana: DDS[],
  carteira: CarteiraDDPS
): Promise<void> {
  const carteiraNorm = normalizarCarteira(carteira);
  if (!carteiraNorm) {
    throw new Error('Selecione obrigatoriamente a carteira (Carteira Maior ou Carteira Menor) antes de gerar o PDF.');
  }

  const ddsSemanaCarteira = filtrarDDSPorCarteira(ddsSemana, carteiraNorm);
  if (ddsSemanaCarteira.length === 0) {
    throw new Error(`Nenhum DDPS encontrado para ${carteiraNorm} neste período.`);
  }

  const t0 = performance.now();
  console.log('[PERF PDF] T0: Início da geração do PDF - Carteira:', carteiraNorm);

  // Agrupa múltiplos DDPS do mesmo dia em rodadas (páginas) separadas para nunca descartar registros
  const obterIndiceDia = (d: DDS): number => {
    if (d.diaSemanaNumero !== undefined && d.diaSemanaNumero !== null && !isNaN(Number(d.diaSemanaNumero))) {
      const n = Number(d.diaSemanaNumero);
      return n === 7 ? 0 : n;
    }
    if (d.diaSemana) {
      const limpo = normalizarTexto(d.diaSemana);
      const match = DIAS_DA_SEMANA_ORDEM_OFICIAL.find((dia) => {
        const alvo = normalizarTexto(dia.nome);
        return limpo && alvo && (limpo.includes(alvo) || alvo.includes(limpo));
      });
      if (match) return match.numero;
    }
    if (d.data) {
      try {
        const dt = parseDataUniversal(d.data);
        if (dt) return dt.getDay();
      } catch {
        // ignora
      }
    }
    return -1;
  };

  const ordenados = [...ddsSemanaCarteira].sort((a, b) =>
    String(a.horario || a.idDDS || '').localeCompare(String(b.horario || b.idDDS || ''))
  );
  const buckets = new Map<number, DDS[]>();
  for (const d of ordenados) {
    const idxDia = obterIndiceDia(d);
    const list = buckets.get(idxDia) || [];
    list.push(d);
    buckets.set(idxDia, list);
  }
  const maxRodadas = Math.max(1, ...Array.from(buckets.values()).map((arr) => arr.length));
  const rodadas: DDS[][] = [];
  for (let r = 0; r < maxRodadas; r++) {
    const rodadaAtual: DDS[] = [];
    for (const [, arr] of buckets.entries()) {
      if (arr[r]) rodadaAtual.push(arr[r]);
    }
    rodadas.push(rodadaAtual.length > 0 ? rodadaAtual : ddsSemanaCarteira);
  }

  // Formato A4 Paisagem (Landscape): 297mm x 210mm
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const t5 = performance.now();
  for (let rodadaIdx = 0; rodadaIdx < rodadas.length; rodadaIdx++) {
    if (rodadaIdx > 0) doc.addPage();
    const { diasMapeados, participantesAcumulados } = await carregarDadosSemanaAcumulados(rodadas[rodadaIdx]);
    if (rodadaIdx === 0) {
      console.log(`[PERF PDF] T5: Dados recebidos pelo frontend e montados, iniciando jsPDF (${(performance.now() - t0).toFixed(2)}ms total)`);
    }

  const pageWidth = doc.internal.pageSize.getWidth(); // 297mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 210mm
  const marginLeft = 6;
  const marginTop = 5;
  const contentWidth = pageWidth - marginLeft * 2; // 285mm

  const ddsReferencia = diasMapeados.find((d) => Boolean(d.dds))?.dds;

  // 1. TÍTULO SUPERIOR PRINCIPAL (Barra superior)
  const titleH = 5.5;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.setFillColor(255, 255, 255);
  doc.rect(marginLeft, marginTop, contentWidth, titleH, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text('DDPS - DIÁLOGO DIÁRIO PARTICIPATIVO DE SEGURANÇA', marginLeft + contentWidth / 2, marginTop + 4, {
    align: 'center'
  });

  // 2. CABEÇALHO DIVIDIDO EM 2 BLOCOS (Metadados à esquerda e Emociograma/Legenda à direita)
  const headerY = marginTop + titleH;
  const headerH = 24.5;
  const leftColW = 182; // Largura do bloco de dados
  const rightColW = contentWidth - leftColW; // 103mm para o bloco de Emociograma

  // Retângulo do Bloco Esquerdo
  doc.rect(marginLeft, headerY, leftColW, headerH);

  // Divisões internas do Bloco Esquerdo
  const row1Y = headerY;
  const row2Y = headerY + 6.1;
  const row3Y = headerY + 12.2;
  const row4Y = headerY + 18.3;

  doc.line(marginLeft, row2Y, marginLeft + leftColW, row2Y);
  doc.line(marginLeft, row3Y, marginLeft + leftColW, row3Y);
  doc.line(marginLeft, row4Y, marginLeft + leftColW, row4Y);

  // Linhas verticais do bloco esquerdo
  const midLeftX = marginLeft + 96;
  doc.line(midLeftX, row1Y, midLeftX, row4Y);

  const intervalo = obterIntervaloSemana(status, ddsSemanaCarteira);
  const contratada = (status as any)?.empresa || (status as any)?.contratada || '';
  const subcontratada = (status as any)?.subcontratada || '';
  const semanaTexto = `${intervalo.dataInicioStr} a ${intervalo.dataFimStr}`;
  
  // Busca o LOCAL do DDS apenas entre os registros da carteira selecionada
  let localStr = '';
  for (const d of diasMapeados) {
    if (d.dds?.local && d.dds.local.trim() !== '') {
      localStr = d.dds.local.trim();
      break;
    }
  }
  if (!localStr) {
    for (const d of ddsSemanaCarteira) {
      if (d?.local && d.local.trim() !== '') {
        localStr = d.local.trim();
        break;
      }
    }
  }
  const ddsComResp = diasMapeados.find((d) => Boolean(d.dds?.responsavel))?.dds;
  const responsavelSHE = ddsComResp?.responsavel || status?.responsavelPadrao || 'Não informado';

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(0, 0, 0);

  // Linha 1: Contratada / Sub-Contratada
  doc.text('Contratada: ', marginLeft + 2, row1Y + 4.2);
  doc.setFont('helvetica', 'bold');
  doc.text(contratada, marginLeft + 20, row1Y + 4.2);

  doc.setFont('helvetica', 'bold');
  doc.text('Sub-Contratada: ', midLeftX + 2, row1Y + 4.2);
  doc.setFont('helvetica', 'normal');
  doc.text(subcontratada, midLeftX + 25, row1Y + 4.2);

  // Linha 2: Semana / Local
  doc.setFont('helvetica', 'bold');
  doc.text('Semana: ', marginLeft + 2, row2Y + 4.2);
  doc.setFont('helvetica', 'normal');
  doc.text(semanaTexto, marginLeft + 16, row2Y + 4.2);

  doc.setFont('helvetica', 'bold');
  doc.text('Local: ', midLeftX + 2, row2Y + 4.2);
  doc.setFont('helvetica', 'normal');
  doc.text(localStr, midLeftX + 13, row2Y + 4.2);

  // Linha 3: Responsável SHE | Carteira
  doc.setFont('helvetica', 'bold');
  doc.text('Responsável SHE: ', marginLeft + 2, row3Y + 4.2);
  doc.setFont('helvetica', 'bold');
  doc.text(responsavelSHE, marginLeft + 28, row3Y + 4.2);

  doc.setFont('helvetica', 'bold');
  doc.text('Carteira: ', midLeftX + 2, row3Y + 4.2);
  doc.setFont('helvetica', 'bold');
  doc.text(carteiraNorm, midLeftX + 16, row3Y + 4.2);

  // BLOCO DIREITO: QUADRO DO EMOCIOGRAMA E LEGENDA
  const rightX = marginLeft + leftColW;
  doc.rect(rightX, headerY, rightColW, headerH);

  // Linhas do bloco direito
  const emHeaderH = 4.2;
  const emRowH = 5.2;
  const legHeaderH = 4.0;
  const legRowH = 5.9;

  const emRow1Y = headerY + emHeaderH;
  const emRow2Y = emRow1Y + emRowH;
  const emRow3Y = emRow2Y + emRowH;
  const legRowY = emRow3Y + legHeaderH;

  // Título Emociograma
  doc.setFillColor(255, 255, 255);
  doc.rect(rightX, headerY, rightColW, emHeaderH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('Emociograma', rightX + rightColW / 2, headerY + 3.1, { align: 'center' });

  // Linha 1: BOM
  doc.setFillColor(220, 252, 231); // Verde claro
  doc.rect(rightX, emRow1Y, 17, emRowH, 'FD');
  drawEmociogramaIcon(doc, 'BOM', rightX + 3.5, emRow1Y + 2.6, 1.8, false);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(0, 0, 0);
  doc.text('BOM', rightX + 8, emRow1Y + 3.4);

  doc.setFillColor(255, 255, 255);
  doc.rect(rightX + 17, emRow1Y, rightColW - 17, emRowH, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.2);
  doc.text('O empregado está apto para praticar suas atividades diárias.', rightX + 18.5, emRow1Y + 3.4);

  // Linha 2: REGULAR
  doc.setFillColor(254, 249, 195); // Amarelo claro
  doc.rect(rightX, emRow2Y, 17, emRowH, 'FD');
  drawEmociogramaIcon(doc, 'REGULAR', rightX + 3.5, emRow2Y + 2.6, 1.8, false);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.8);
  doc.text('REGULA', rightX + 7, emRow2Y + 3.4);

  doc.setFillColor(255, 255, 255);
  doc.rect(rightX + 17, emRow2Y, rightColW - 17, emRowH, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(4.3);
  doc.text(
    'O supervisor/encarregado deverá conversar com o empregado. Em caso extremo, o',
    rightX + 18.5,
    emRow2Y + 2.2
  );
  doc.text(
    'empregado não deve executar a atividade, e deve ser remanejado para outra atividade.',
    rightX + 18.5,
    emRow2Y + 4.2
  );

  // Linha 3: RUIM
  doc.setFillColor(254, 226, 226); // Vermelho claro
  doc.rect(rightX, emRow3Y, 17, emRowH, 'FD');
  drawEmociogramaIcon(doc, 'RUIM', rightX + 3.5, emRow3Y + 2.6, 1.8, false);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('RUIM', rightX + 7.5, emRow3Y + 3.4);

  doc.setFillColor(255, 255, 255);
  doc.rect(rightX + 17, emRow3Y, rightColW - 17, emRowH, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(4.3);
  doc.text(
    'Precisa de orientação e acompanhamento. Não deve executar a atividade, e deve ser',
    rightX + 18.5,
    emRow3Y + 2.2
  );
  doc.text('encaminhado ao serviço médico/assistente social.', rightX + 18.5, emRow3Y + 4.2);

  // Linha 4: Legenda
  doc.setFillColor(255, 255, 255);
  doc.rect(rightX, emRow3Y + emRowH, rightColW, legHeaderH + legRowH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6);
  doc.text('Legenda', rightX + rightColW / 2, emRow3Y + emRowH + 2.8, { align: 'center' });
  doc.line(rightX, emRow3Y + emRowH + 3.6, rightX + rightColW, emRow3Y + emRowH + 3.6);

  // Itens da Legenda (AT, FA, FE, FO, DE)
  doc.setFontSize(5);
  doc.setFont('helvetica', 'bold');
  doc.text('AT', rightX + 2, emRow3Y + emRowH + 6.8);
  doc.setFont('helvetica', 'normal');
  doc.text('ATESTADO', rightX + 6, emRow3Y + emRowH + 6.8);

  doc.setFont('helvetica', 'bold');
  doc.text('FA', rightX + 23, emRow3Y + emRowH + 6.8);
  doc.setFont('helvetica', 'normal');
  doc.text('FALTA', rightX + 28, emRow3Y + emRowH + 6.8);

  doc.setFont('helvetica', 'bold');
  doc.text('FE', rightX + 42, emRow3Y + emRowH + 6.8);
  doc.setFont('helvetica', 'normal');
  doc.text('FÉRIAS', rightX + 47, emRow3Y + emRowH + 6.8);

  doc.setFont('helvetica', 'bold');
  doc.text('FO', rightX + 62, emRow3Y + emRowH + 6.8);
  doc.setFont('helvetica', 'normal');
  doc.text('FOLGA', rightX + 67, emRow3Y + emRowH + 6.8);

  doc.setFont('helvetica', 'bold');
  doc.text('DE', rightX + 81, emRow3Y + emRowH + 6.8);
  doc.setFont('helvetica', 'normal');
  doc.text('DESLIGADO', rightX + 86, emRow3Y + emRowH + 6.8);

  // 3. TABELA DE DIAS / CONTEÚDO PROGRAMÁTICO
  const progTableY = headerY + headerH;
  const diaColW = 27;
  const temaColW = 70;
  const conteudoColW = contentWidth - diaColW - temaColW;
  const progRowH = 3.6;

  // Cabeçalho da tabela de conteúdo
  doc.setFillColor(255, 255, 255);
  doc.rect(marginLeft, progTableY, contentWidth, progRowH, 'FD');
  doc.line(marginLeft + diaColW, progTableY, marginLeft + diaColW, progTableY + progRowH * 8);
  doc.line(marginLeft + diaColW + temaColW, progTableY, marginLeft + diaColW + temaColW, progTableY + progRowH * 8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.text('DIA', marginLeft + diaColW / 2, progTableY + 2.6, { align: 'center' });
  doc.text('TEMA', marginLeft + diaColW + temaColW / 2, progTableY + 2.6, { align: 'center' });
  doc.text(
    'CONTEÚDO PROGRAMÁTICO (de acordo com as atividades a serem desenvolvidas)',
    marginLeft + diaColW + temaColW + conteudoColW / 2,
    progTableY + 2.6,
    { align: 'center' }
  );

  // 7 Linhas para os 7 dias
  diasMapeados.forEach((d, idx) => {
    const rowY = progTableY + progRowH * (idx + 1);
    doc.rect(marginLeft, rowY, contentWidth, progRowH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    doc.text(d.dia.nome, marginLeft + diaColW / 2, rowY + 2.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.3);

    const tema = d.dds?.tema || '';
    const conteudo = d.dds?.conteudo || '';

    doc.text(doc.splitTextToSize(tema, temaColW - 2)[0] || '', marginLeft + diaColW + 2, rowY + 2.5);
    doc.text(
      doc.splitTextToSize(conteudo, conteudoColW - 2)[0] || '',
      marginLeft + diaColW + temaColW + 2,
      rowY + 2.5
    );
  });

  // 4. TABELA PRINCIPAL DE PARTICIPANTES E EMOCIOGRAMA SEMANAL
  const partTableY = progTableY + progRowH * 8;
  const numColW = 6;
  const nomeColW = 60;
  const diasTotalW = contentWidth - numColW - nomeColW;
  const diaBlockW = diasTotalW / 7; // ~31.28mm por dia da semana
  const emoColW = 4.2; // 3 colunas de emoji = 12.6mm
  const rubricaColW = diaBlockW - emoColW * 3; // ~18.68mm

  // Cabeçalho dos Participantes (Linha 1: N° | NOME | 7 Dias)
  const headH1 = 3.6;
  const headH2 = 3.4;
  const headH3 = 3.4;
  const headH4 = 4.8;
  const totalHeadH = headH1 + headH2 + headH3 + headH4; // 15.2mm

  doc.setFillColor(255, 255, 255);
  doc.rect(marginLeft, partTableY, contentWidth, totalHeadH, 'FD');

  // Colunas N° e NOME
  doc.rect(marginLeft, partTableY, numColW, totalHeadH);
  doc.rect(marginLeft + numColW, partTableY, nomeColW, totalHeadH);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('N°', marginLeft + numColW / 2, partTableY + totalHeadH / 2 + 1, { align: 'center' });
  doc.text('NOME', marginLeft + numColW + nomeColW / 2, partTableY + totalHeadH / 2 + 1, { align: 'center' });

  // Desenha os cabeçalhos dos 7 dias
  diasMapeados.forEach((d, idx) => {
    const diaX = marginLeft + numColW + nomeColW + idx * diaBlockW;

    // Linha 1: Nome do Dia (ex: SEGUNDA - FEIRA)
    doc.rect(diaX, partTableY, diaBlockW, headH1);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.5);
    doc.text(d.dia.diaCurto, diaX + diaBlockW / 2, partTableY + 2.6, { align: 'center' });

    // Linha 2: DATA
    const h2Y = partTableY + headH1;
    doc.rect(diaX, h2Y, diaBlockW, headH2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.2);
    doc.text('DATA:', diaX + 1.5, h2Y + 2.5);

    doc.setFont('helvetica', 'normal');
    const dataStr = d.dds?.data ? formatarDataApenas(d.dds.data) : intervalo.datasDias[idx];
    doc.text(dataStr, diaX + 10, h2Y + 2.5);

    // Linha 3: HORA
    const h3Y = h2Y + headH2;
    doc.rect(diaX, h3Y, diaBlockW, headH3);
    doc.setFont('helvetica', 'bold');
    doc.text('HORA:', diaX + 1.5, h3Y + 2.5);

    doc.setFont('helvetica', 'normal');
    const horaStr = d.dds?.horario ? formatarHoraApenas(d.dds.horario) : '########';
    doc.text(horaStr, diaX + 10, h3Y + 2.5);

    // Linha 4: Como estou me sentindo? / Rubrica
    const h4Y = h3Y + headH3;
    const emoBlockW = emoColW * 3;
    doc.rect(diaX, h4Y, emoBlockW, headH4);
    doc.rect(diaX + emoBlockW, h4Y, rubricaColW, headH4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(4.2);
    doc.text('Como estou', diaX + emoBlockW / 2, h4Y + 2.1, { align: 'center' });
    doc.text('me sentindo?', diaX + emoBlockW / 2, h4Y + 3.9, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.2);
    doc.text('Rubrica', diaX + emoBlockW + rubricaColW / 2, h4Y + 3.1, { align: 'center' });
  });

  // LINHAS DOS PARTICIPANTES (Minimo 20 ou total de colaboradores ativos)
  const partRowH = 4.4;
  const bodyStartY = partTableY + totalHeadH;
  const totalRows = Math.max(20, participantesAcumulados.length);

  for (let rowIdx = 0; rowIdx < totalRows; rowIdx++) {
    const rowY = bodyStartY + rowIdx * partRowH;
    const part = participantesAcumulados[rowIdx];

    // Coluna N°
    doc.rect(marginLeft, rowY, numColW, partRowH);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6);
    doc.setTextColor(0, 0, 0);
    doc.text(String(rowIdx + 1), marginLeft + numColW / 2, rowY + 3.1, { align: 'center' });

    // Coluna NOME
    doc.rect(marginLeft + numColW, rowY, nomeColW, partRowH);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    if (part) {
      doc.text(part.nome.toUpperCase(), marginLeft + numColW + 1.5, rowY + 3.1);
    }

    // Colunas dos 7 Dias
    diasMapeados.forEach((_, diaIdx) => {
      const diaX = marginLeft + numColW + nomeColW + diaIdx * diaBlockW;
      const emoBlockX = diaX;
      const rubricaX = diaX + emoColW * 3;

      // Sub-colunas dos Emojis (Verde, Amarelo, Vermelho)
      const reg = part ? part.dias[diaIdx] : undefined;
      const isAusente = Boolean(reg && reg.ausente);
      const isPresent = Boolean(reg && reg.presente && !isAusente);
      const emo = isPresent ? (reg.emociograma || 'BOM') : '';

      // Coluna 1: BOM (Verde)
      doc.setFillColor(220, 252, 231);
      doc.rect(emoBlockX, rowY, emoColW, partRowH, 'FD');
      drawEmociogramaIcon(
        doc,
        'BOM',
        emoBlockX + emoColW / 2,
        rowY + partRowH / 2,
        1.4,
        isPresent && emo === 'BOM'
      );

      // Coluna 2: REGULAR (Amarelo)
      doc.setFillColor(254, 249, 195);
      doc.rect(emoBlockX + emoColW, rowY, emoColW, partRowH, 'FD');
      drawEmociogramaIcon(
        doc,
        'REGULAR',
        emoBlockX + emoColW * 1.5,
        rowY + partRowH / 2,
        1.4,
        isPresent && (emo === 'REGULAR' || emo === 'REGULA' || emo === 'REG')
      );

      // Coluna 3: RUIM (Vermelho)
      doc.setFillColor(254, 226, 226);
      doc.rect(emoBlockX + emoColW * 2, rowY, emoColW, partRowH, 'FD');
      drawEmociogramaIcon(
        doc,
        'RUIM',
        emoBlockX + emoColW * 2.5,
        rowY + partRowH / 2,
        1.4,
        isPresent && emo === 'RUIM'
      );

      // Coluna Rubrica
      doc.setFillColor(255, 255, 255);
      doc.rect(rubricaX, rowY, rubricaColW, partRowH, 'FD');

      if (isAusente) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(4.8);
        doc.setTextColor(180, 0, 0);
        const txtMotivo = sanitizeMotivoAusencia(reg?.motivoAusencia) || 'Ausente';
        const line = doc.splitTextToSize(txtMotivo, rubricaColW - 0.5)[0] || txtMotivo;
        doc.text(line, rubricaX + rubricaColW / 2, rowY + 3.1, { align: 'center' });
        doc.setTextColor(0, 0, 0);
      } else if (isPresent) {
        // Se houver assinatura digital (base64) ou marcação de presença
        if (reg.assinatura && reg.assinatura.startsWith('data:image')) {
          console.log(`[DIAGNÓSTICO PDF FRONTEND] Desenhando assinatura participante ${part.idFuncionario} dia ${diaIdx}: ASSINATURA ENVIADA AO PDF: true, TAMANHO: ${reg.assinatura.length}`);
          try {
            doc.addImage(
              reg.assinatura,
              'PNG',
              rubricaX + 1,
              rowY + 0.4,
              rubricaColW - 2,
              partRowH - 0.8
            );
          } catch {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(5);
            doc.text('✓ Assinado', rubricaX + rubricaColW / 2, rowY + 3.1, { align: 'center' });
          }
        } else {
          console.log(`[DIAGNÓSTICO PDF FRONTEND] Participante ${part.idFuncionario} dia ${diaIdx} sem imagem Base64: ASSINATURA ENVIADA AO PDF: false`);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(5.5);
          doc.text('✓', rubricaX + rubricaColW / 2, rowY + 3.1, { align: 'center' });
        }
      }
    });
  }

  // 5. LINHA DE ASSINATURA DO ENCARREGADO RESPONSÁVEL PELO DDS
  const encRowY = bodyStartY + totalRows * partRowH;
  const encRowH = 9.0;

  // Bloco Esquerdo de texto (descrição fixa obrigatória)
  doc.setFillColor(255, 255, 255);
  doc.rect(marginLeft, encRowY, numColW + nomeColW, encRowH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.8);
  doc.setTextColor(0, 0, 0);
  doc.text('Assinatura do encarregado responsável pelo DDS', marginLeft + 2, encRowY + 5.2);

  // 7 Caixas de Assinatura para cada dia (assinatura abaixo da descrição + nome do Responsável pelo DDS)
  diasMapeados.forEach((d, diaIdx) => {
    const diaX = marginLeft + numColW + nomeColW + diaIdx * diaBlockW;
    doc.rect(diaX, encRowY, diaBlockW, encRowH);

    const nomeRespDDS = d.dds?.encarregadoNome ? String(d.dds.encarregadoNome).trim() : '';
    if (nomeRespDDS) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(4.4);
      doc.setTextColor(60, 60, 60);
      const nomeLinha = doc.splitTextToSize(nomeRespDDS, diaBlockW - 2)[0] || nomeRespDDS;
      doc.text(nomeLinha, diaX + diaBlockW / 2, encRowY + 2.3, { align: 'center' });
      doc.setTextColor(0, 0, 0);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(4.8);
    doc.text('Ass:', diaX + 1.2, encRowY + 6.4);

    if (d.dds && d.dds.assinaturaEncarregado && String(d.dds.assinaturaEncarregado).startsWith('data:image')) {
      console.log(`[DIAGNÓSTICO PDF FRONTEND] Desenhando assinatura encarregado dia ${diaIdx}: ASSINATURA ENVIADA AO PDF: true, TAMANHO: ${String(d.dds.assinaturaEncarregado).length}`);
      try {
        doc.addImage(
          String(d.dds.assinaturaEncarregado),
          'PNG',
          diaX + 6.2,
          encRowY + 2.8,
          diaBlockW - 7.4,
          encRowH - 3.4
        );
      } catch (err) {
        console.warn(`[PDF] Erro ao renderizar assinatura encarregado do dia ${diaIdx}:`, err);
      }
    } else {
      console.log(`[DIAGNÓSTICO PDF FRONTEND] Encarregado dia ${diaIdx} sem imagem Base64: ASSINATURA ENVIADA AO PDF: false`);
    }
  });

  // 6. LINHA DE OBSERVAÇÃO
  const obsRowY = encRowY + encRowH;
  const obsRowH = 5.0;

  doc.rect(marginLeft, obsRowY, contentWidth, obsRowH);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6);
  doc.text('Observação:', marginLeft + 2, obsRowY + 3.4);

  if (rodadas.length > 1) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor(90, 90, 90);
    doc.text(`Folha ${rodadaIdx + 1} de ${rodadas.length}`, marginLeft + contentWidth - 2, obsRowY + 3.4, { align: 'right' });
    doc.setTextColor(0, 0, 0);
  }
  } // Fim do loop de rodadas/páginas

  const t6 = performance.now();
  console.log(`[PERF PDF] T6: Desenho do jsPDF concluído (${(t6 - t5).toFixed(2)}ms)`);

  // Salva o PDF com nome padronizado contendo a carteira selecionada
  const nomeArquivo = `DDPS_Folha_Semanal_${slugCarteira(carteiraNorm)}_${status?.semana || 'Oficial'}_${new Date().toISOString().slice(0, 10)}.pdf`;
  doc.save(nomeArquivo);

  const t7 = performance.now();
  console.log(`[PERF PDF] T7: Download do PDF concluído (Tempo total T0->T7: ${(t7 - t0).toFixed(2)}ms)`);
}

/* ============================================================
 * PDF INDIVIDUAL POR REGISTRO DE DDPS (INDEPENDENTE POR ID_DDS)
 * ============================================================ */

export async function gerarPDFIndividualDDPS(
  status: DDPSStatus | null,
  ddsBase: DDS,
  carteiraObrigatoria?: CarteiraDDPS
): Promise<void> {
  if (!ddsBase || !ddsBase.idDDS) {
    throw new Error('Registro DDPS inválido para geração de PDF individual.');
  }

  let ddsCompleto: DDS = { ...ddsBase };
  let participantes: Participante[] = Array.isArray(ddsBase.participantes) ? [...ddsBase.participantes] : [];

  // Carrega os dados completos exclusivamente deste ID_DDS (nunca mistura registros do mesmo dia)
  try {
    const res = await api.getDDSCompleto(ddsBase.idDDS);
    if (res && res.sucesso) {
      if (res.dds) {
        ddsCompleto = {
          ...ddsBase,
          ...res.dds,
          encarregadoNome: res.dds.encarregadoNome || ddsBase.encarregadoNome || '',
          assinaturaEncarregado: res.dds.assinaturaEncarregado || ddsBase.assinaturaEncarregado || ''
        };
      }
      if (Array.isArray(res.participantes) && res.participantes.length > 0) {
        participantes = res.participantes;
      }
    }
  } catch (err) {
    console.warn('[PDF INDIVIDUAL] Fallback para dados locais do registro:', err);
  }

  if (!ddsCompleto.assinaturaEncarregado || ddsCompleto.assinaturaEncarregado.trim() === '') {
    try {
      const assEnc = await api.buscarAssinaturaEncarregado(ddsBase.idDDS);
      if (assEnc) ddsCompleto.assinaturaEncarregado = assEnc;
    } catch {
      // ignora
    }
  }

  const carteiraRegistro = normalizarCarteira(ddsCompleto.carteira);
  const carteiraInformada = carteiraObrigatoria ? normalizarCarteira(carteiraObrigatoria) : '';
  const carteiraExib = carteiraInformada || carteiraRegistro;

  if (!carteiraExib) {
    throw new Error('Selecione obrigatoriamente a carteira (Carteira Maior ou Carteira Menor) antes de gerar o PDF.');
  }
  if (carteiraRegistro && carteiraInformada && carteiraRegistro !== carteiraInformada) {
    throw new Error(`Este registro pertence à ${carteiraRegistro} e não pode ser emitido como ${carteiraInformada}.`);
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const margin = 12;
  const contentW = pageWidth - margin * 2;
  const bottomLimit = pageHeight - 16;

  const dataExib = ddsCompleto.data ? formatarDataApenas(ddsCompleto.data) : 'Não informado';
  const horaExib = ddsCompleto.horario ? formatarHoraApenas(ddsCompleto.horario) : 'Não informado';
  const empresaStr = String((status as any)?.empresa || (status as any)?.contratada || '').trim();
  const respSHE = String(ddsCompleto.responsavel || status?.responsavelPadrao || 'Não informado').trim();
  const respDDSNome = String(ddsCompleto.encarregadoNome || '').trim();

  // Cabeçalho institucional branco, limpo e corporativo (repetido em todas as páginas)
  const desenharCabecalho = () => {
    doc.setDrawColor(180, 185, 195);
    doc.setFillColor(255, 255, 255);
    doc.setLineWidth(0.35);
    doc.rect(margin, 10, contentW, 24, 'FD');

    // Faixa superior discreta
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(90, 96, 108);
    doc.text(empresaStr ? `${empresaStr} | DDPS` : 'DDPS — REGISTRO INDIVIDUAL', margin + 4, 15.5);
    doc.setFont('helvetica', 'normal');
    doc.text(`ID: ${ddsCompleto.idDDS}`, pageWidth - margin - 4, 15.5, { align: 'right' });

    doc.setDrawColor(220, 224, 230);
    doc.line(margin, 17.8, pageWidth - margin, 17.8);

    // Título central
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(20, 24, 32);
    doc.text('DIÁLOGO DIÁRIO PARTICIPATIVO DE SEGURANÇA', pageWidth / 2, 24.5, { align: 'center' });

    doc.setDrawColor(220, 224, 230);
    doc.line(margin, 27.2, pageWidth - margin, 27.2);

    // Linha inferior: Data | Horário | Carteira | Responsável SHE
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(55, 62, 74);
    const linhaMeta = `Data: ${dataExib}  |  Horário: ${horaExib}  |  ${carteiraExib}  |  Responsável SHE: ${respSHE}`;
    doc.text(linhaMeta, pageWidth / 2, 31.6, { align: 'center' });
    doc.setTextColor(0, 0, 0);
  };

  let y = 39;
  desenharCabecalho();

  const ensureSpace = (neededH: number) => {
    if (y + neededH > bottomLimit) {
      doc.addPage();
      desenharCabecalho();
      y = 39;
    }
  };

  // Bloco de identificação do DDPS
  const drawInfoField = (label: string, value: string, x: number, topY: number, width: number, minH = 11) => {
    const safeVal = value && value.trim() ? value.trim() : 'Não informado';
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const lines = doc.splitTextToSize(safeVal, width - 5);
    const boxH = Math.max(minH, 6.2 + lines.length * 4.0);
    doc.setDrawColor(195, 200, 208);
    doc.setFillColor(255, 255, 255);
    doc.rect(x, topY, width, boxH, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 108, 120);
    doc.text(label.toUpperCase(), x + 2.5, topY + 3.8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(20, 24, 32);
    doc.text(lines, x + 2.5, topY + 8.0);
    return boxH;
  };

  const halfW = contentW / 2;
  const hRow1 = Math.max(
    drawInfoField('Local', ddsCompleto.local || '', margin, y, halfW),
    drawInfoField('Dia da Semana', ddsCompleto.diaSemana || '', margin + halfW, y, halfW)
  );
  y += hRow1 + 1.5;

  const hRow2 = Math.max(
    drawInfoField('Responsável SHE pelo DDS', respSHE, margin, y, halfW),
    drawInfoField('Responsável pelo DDS', respDDSNome, margin + halfW, y, halfW)
  );
  y += hRow2 + 2.5;

  // Tema
  const temaLines = doc.splitTextToSize(ddsCompleto.tema || 'Não informado', contentW - 5);
  const temaH = Math.max(12, 6.5 + temaLines.length * 4.3);
  ensureSpace(temaH + 3);
  y += drawInfoField('Tema', ddsCompleto.tema || 'Não informado', margin, y, contentW, 12) + 2.5;

  // Conteúdo Programático
  const conteudoLines = doc.splitTextToSize(ddsCompleto.conteudo || 'Não informado', contentW - 5);
  const conteudoH = Math.max(18, 7 + conteudoLines.length * 4.0);
  ensureSpace(conteudoH + 3);
  y += drawInfoField('Conteúdo Programático', ddsCompleto.conteudo || 'Não informado', margin, y, contentW, 18) + 2.5;

  // Observações (quando houver)
  if (ddsCompleto.observacoes && ddsCompleto.observacoes.trim()) {
    const obsLines = doc.splitTextToSize(ddsCompleto.observacoes.trim(), contentW - 5);
    const obsH = Math.max(12, 6.5 + obsLines.length * 4.0);
    ensureSpace(obsH + 3);
    y += drawInfoField('Observações', ddsCompleto.observacoes.trim(), margin, y, contentW, 12) + 3;
  } else {
    y += 1.5;
  }

  // Tabela de Participantes
  ensureSpace(18);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(25, 30, 40);
  doc.text(`LISTA DE PRESENÇA E EMOCIOGRAMA (${participantes.length} participante(s))`, margin, y + 3.5);
  y += 5.5;

  const colN = 10;
  const colNome = 86;
  const colEmo = 30;
  const colAss = contentW - colN - colNome - colEmo;

  const drawPartHeader = () => {
    doc.setDrawColor(160, 166, 176);
    doc.setFillColor(244, 246, 248);
    doc.rect(margin, y, contentW, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(35, 42, 54);
    doc.text('Nº', margin + colN / 2, y + 4.7, { align: 'center' });
    doc.text('NOME DO PARTICIPANTE', margin + colN + 2, y + 4.7);
    doc.text('EMOCIOGRAMA', margin + colN + colNome + colEmo / 2, y + 4.7, { align: 'center' });
    doc.text('ASSINATURA / JUSTIFICATIVA', margin + colN + colNome + colEmo + colAss / 2, y + 4.7, { align: 'center' });
    y += 7;
  };

  drawPartHeader();

  const partSorted = [...participantes].sort((a, b) =>
    String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR')
  );

  const rowH = 9.5;
  if (partSorted.length === 0) {
    doc.setDrawColor(195, 200, 208);
    doc.rect(margin, y, contentW, 9);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(110, 115, 125);
    doc.text('Nenhum participante registrado neste diálogo.', margin + contentW / 2, y + 5.7, { align: 'center' });
    y += 9;
  } else {
    partSorted.forEach((p, idx) => {
      if (y + rowH > bottomLimit) {
        doc.addPage();
        desenharCabecalho();
        y = 39;
        drawPartHeader();
      }

      doc.setDrawColor(195, 200, 208);
      doc.setFillColor(255, 255, 255);
      doc.rect(margin, y, colN, rowH, 'FD');
      doc.rect(margin + colN, y, colNome, rowH, 'FD');
      doc.rect(margin + colN + colNome, y, colEmo, rowH, 'FD');
      doc.rect(margin + colN + colNome + colEmo, y, colAss, rowH, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(40, 45, 55);
      doc.text(String(idx + 1), margin + colN / 2, y + 5.8, { align: 'center' });

      const nomeFmt = doc.splitTextToSize(String(p.nome || '').toUpperCase(), colNome - 4)[0] || '';
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.text(nomeFmt, margin + colN + 2, y + 5.8);

      const isAusente = Boolean(p.ausente);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      if (isAusente) {
        doc.setTextColor(175, 30, 30);
        doc.text('AUSENTE', margin + colN + colNome + colEmo / 2, y + 5.8, { align: 'center' });
        const motivo = sanitizeMotivoAusencia(p.motivoAusencia) || 'Ausente';
        doc.text(motivo, margin + colN + colNome + colEmo + colAss / 2, y + 5.8, { align: 'center' });
      } else {
        const emo = String(p.emociograma || 'BOM').toUpperCase();
        if (emo === 'BOM') doc.setTextColor(21, 128, 61);
        else if (emo === 'REGULAR') doc.setTextColor(161, 98, 7);
        else doc.setTextColor(185, 28, 28);
        doc.text(emo, margin + colN + colNome + colEmo / 2, y + 5.8, { align: 'center' });
        doc.setTextColor(0, 0, 0);

        if (p.assinatura && String(p.assinatura).startsWith('data:image')) {
          try {
            doc.addImage(String(p.assinatura), 'PNG', margin + colN + colNome + colEmo + 6, y + 0.8, colAss - 12, rowH - 1.6);
          } catch {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7);
            doc.text('Assinado', margin + colN + colNome + colEmo + colAss / 2, y + 5.8, { align: 'center' });
          }
        } else {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7);
          doc.text('Presença confirmada', margin + colN + colNome + colEmo + colAss / 2, y + 5.8, { align: 'center' });
        }
      }

      doc.setTextColor(0, 0, 0);
      y += rowH;
    });
  }

  // Bloco fixo obrigatório de assinatura do responsável pelo DDS
  y += 6;
  const sigBoxH = 34;
  ensureSpace(sigBoxH + 2);

  doc.setDrawColor(160, 166, 176);
  doc.setFillColor(255, 255, 255);
  doc.rect(margin, y, contentW, sigBoxH, 'FD');

  // Descrição fixa exata solicitada
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(20, 24, 32);
  doc.text('Assinatura do encarregado responsável pelo DDS', margin + contentW / 2, y + 6.5, { align: 'center' });

  // Área da assinatura digital abaixo da descrição fixa
  if (ddsCompleto.assinaturaEncarregado && String(ddsCompleto.assinaturaEncarregado).startsWith('data:image')) {
    try {
      doc.addImage(
        String(ddsCompleto.assinaturaEncarregado),
        'PNG',
        margin + contentW / 2 - 36,
        y + 8.5,
        72,
        16
      );
    } catch (err) {
      console.warn('[PDF INDIVIDUAL] Erro ao desenhar assinatura do responsável:', err);
    }
  }

  // Linha e nome digitado em "Responsável pelo DDS"
  doc.setDrawColor(100, 108, 120);
  doc.setLineWidth(0.3);
  doc.line(margin + contentW / 2 - 48, y + 26, margin + contentW / 2 + 48, y + 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(35, 42, 54);
  doc.text(
    respDDSNome ? `Responsável pelo DDS: ${respDDSNome}` : 'Responsável pelo DDS: Não informado',
    margin + contentW / 2,
    y + 30.8,
    { align: 'center' }
  );

  // Rodapé discreto com paginação própria (Página X de Y)
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(220, 224, 230);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(110, 118, 130);
    doc.text(`DDPS • Registro ${ddsCompleto.idDDS}`, margin, pageHeight - 7.5);
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - margin, pageHeight - 7.5, { align: 'right' });
  }

  const safeId = String(ddsCompleto.idDDS).replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`DDPS_Individual_${slugCarteira(carteiraExib)}_${safeId}.pdf`);
}

/**
 * ============================================================================
 * GERADOR DE RELATÓRIO GERENCIAL PDF PROFISSIONAL (ADMIN)
 * ============================================================================
 */
export function gerarRelatorioGerencialPDF(
  ddsFiltrados: any[],
  metricas: any,
  filtroPeriodo: string = 'todos',
  filtroResponsavel: string = 'todos',
  carteiraSelecionada?: CarteiraDDPS
) {
  const carteiraNorm = normalizarCarteira(carteiraSelecionada);
  if (!carteiraNorm) {
    throw new Error('Selecione obrigatoriamente a carteira (Carteira Maior ou Carteira Menor) antes de gerar o relatório gerencial.');
  }

  const ddsPorCarteira = filtrarDDSPorCarteira(ddsFiltrados, carteiraNorm);
  if (ddsPorCarteira.length === 0) {
    throw new Error(`Nenhum DDPS de ${carteiraNorm} encontrado com os filtros atuais.`);
  }

  const doc = new jsPDF('p', 'mm', 'a4');
  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const margin = 14;
  const usableWidth = pageWidth - margin * 2; // 182mm

  // Definições de altura para o cabeçalho corporativo institucional
  const headerHeight = 26;
  const contentTopMargin = margin + headerHeight + 4; // 44mm
  let currentY = contentTopMargin;

  // Função auxiliar para checar quebra de página
  const checkPageBreak = (neededHeight: number) => {
    if (currentY + neededHeight > pageHeight - 18) {
      doc.addPage();
      currentY = contentTopMargin;
    }
  };

  // ==========================================
  // SEÇÃO 1 — RESUMO EXECUTIVO
  // ==========================================
  checkPageBreak(35);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('1. RESUMO EXECUTIVO', margin, currentY);
  currentY += 6;

  const summaryData = [
    ['Total de DDPS Realizados', String(metricas.totalDDPS), 'Total de diálogos registrados no período.'],
    ['Duração Média (Convencional)', metricas.duracaoMediaConvencional !== null ? `${metricas.duracaoMediaConvencional} min` : 'N/D', 'Média de tempo dos DDPS convencionais.'],
    ['Término Médio (Convencional)', String(metricas.horarioMedioTerminoConvencional), 'Horário médio real de conclusão.'],
    ['Aderência à Meta', `${metricas.percMetaConvencional}%`, 'Percentual concluído em até 20 min.'],
    ['Dentro da Meta (≤ 20 min)', String(metricas.countMetaConvencional), 'Diálogos finalizados até 07:20.'],
    ['Duração Excessiva (> 20 min)', String(metricas.countExcessivaConvencional), 'Diálogos finalizados após 07:20.'],
    ['Total de Participantes', String(metricas.totalParticipantes), 'Soma de presenças em todos os DDPS.'],
    ['Média por Diálogo', String(metricas.mediaParticipantes), 'Média de participantes por sessão.']
  ];

  (doc as any).autoTable({
    startY: currentY,
    head: [['Indicador', 'Valor', 'Descrição Explicativa']],
    body: summaryData,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
    bodyStyles: { fontSize: 8, textColor: [51, 65, 85] },
    columnStyles: {
      0: { cellWidth: 55, fontStyle: 'bold' },
      1: { cellWidth: 35, halign: 'center', fontStyle: 'bold' },
      2: { cellWidth: 92 }
    },
    margin: { left: margin, right: margin, top: contentTopMargin, bottom: 18 }
  });

  currentY = (doc as any).lastAutoTable.finalY + 10;

  // ==========================================
  // SEÇÃO 2 — REGRA DE DURAÇÃO
  // ==========================================
  checkPageBreak(30);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('2. REGRA OFICIAL DE DURAÇÃO E DESEMPENHO', margin, currentY);
  currentY += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const regraTexto = 
    '• Horário de Referência de Início: Fixado em 07:00 (America/Sao_Paulo).\n' +
    '• Conclusão Oficial: Representada estritamente pelo horário da assinatura final do responsável pelo DDPS.\n' +
    '• Fórmula de Duração: Tempo transcorrido entre 07:00 e a assinatura final do responsável.\n' +
    '• Classificação Binária Oficial:\n' +
    '   - Dentro da Meta: Conclusão até 07:20 (duração ≤ 20 min).\n' +
    '   - Duração Excessiva: Conclusão após 07:20 (duração > 20 min).\n' +
    'Nota: Não são utilizadas faixas de atenção intermediárias. Registros históricos sem horário de conclusão são marcados como Indisponível (N/D) sem atribuição de tempo fictício.';
  
  doc.text(doc.splitTextToSize(regraTexto, usableWidth), margin, currentY);
  currentY += 32;

  // ==========================================
  // SEÇÃO 3 — DDPS GERAL DA ENGENHARIA
  // ==========================================
  checkPageBreak(30);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('3. SEÇÃO ESPECIAL — DDPS GERAL DA ENGENHARIA', margin, currentY);
  currentY += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const geralDesc = 
    'Os DDPS Gerais da Engenharia são identificados automaticamente pelo prefixo "DDPS Geral" no título. Esses encontros permanecem contabilizados no total de atividades e participações, mas possuem indicadores próprios e não interferem nos resultados de duração e meta dos DDPS convencionais.';
  doc.text(doc.splitTextToSize(geralDesc, usableWidth), margin, currentY);
  currentY += 14;

  const geralSummary = [
    ['Total de DDPS Gerais Realizados', String(metricas.finalizadosGerais)],
    ['Duração Média dos DDPS Gerais', metricas.duracaoMediaGeral !== null ? `${metricas.duracaoMediaGeral} min` : 'N/D'],
    ['Horário Médio de Término Geral', String(metricas.horarioMedioTerminoGeral)],
    ['Participantes Alcançados (Geral)', String(metricas.totalParticipantesGerais)]
  ];

  (doc as any).autoTable({
    startY: currentY,
    head: [['Indicador Especial (DDPS Geral)', 'Métrica']],
    body: geralSummary,
    theme: 'grid',
    headStyles: { fillColor: [79, 70, 229], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
    bodyStyles: { fontSize: 8, textColor: [51, 65, 85] },
    columnStyles: {
      0: { cellWidth: 120, fontStyle: 'bold' },
      1: { cellWidth: 62, halign: 'center', fontStyle: 'bold' }
    },
    margin: { left: margin, right: margin, top: contentTopMargin, bottom: 18 }
  });

  currentY = (doc as any).lastAutoTable.finalY + 10;

  // ==========================================
  // SEÇÃO 4 — ANÁLISE DE DURAÇÃO
  // ==========================================
  checkPageBreak(25);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('4. DISTRIBUIÇÃO DA CLASSIFICAÇÃO DE DESEMPENHO', margin, currentY);
  currentY += 6;

  const duracaoAnalysisData = [
    ['Dentro da Meta (≤ 20 min)', String(metricas.countMetaConvencional), `${metricas.percMetaConvencional}%`],
    ['Duração Excessiva (> 20 min)', String(metricas.countExcessivaConvencional), `${metricas.percExcessivaConvencional}%`]
  ];

  (doc as any).autoTable({
    startY: currentY,
    head: [['Classificação de Desempenho', 'Quantidade', 'Percentual (%)']],
    body: duracaoAnalysisData,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
    bodyStyles: { fontSize: 8, textColor: [51, 65, 85] },
    columnStyles: {
      0: { cellWidth: 90, fontStyle: 'bold' },
      1: { cellWidth: 46, halign: 'center' },
      2: { cellWidth: 46, halign: 'center', fontStyle: 'bold' }
    },
    margin: { left: margin, right: margin, top: contentTopMargin, bottom: 18 }
  });

  currentY = (doc as any).lastAutoTable.finalY + 10;

  // ==========================================
  // SEÇÃO 5 — TEMAS MAIS ABORDADOS
  // ==========================================
  checkPageBreak(30);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('5. RANKING DOS TEMAS MAIS ABORDADOS', margin, currentY);
  currentY += 6;

  const temasRows = (metricas.temasOrdenados || []).map((t: any, idx: number) => [
    `#${idx + 1}`,
    t.tema + (t.isGeral ? ' [DDPS GERAL]' : ''),
    String(t.qtd),
    `${t.percentual}%`
  ]);

  (doc as any).autoTable({
    startY: currentY,
    head: [['Pos.', 'Tema / Assunto de Segurança', 'Ocorrências', 'Representatividade']],
    body: temasRows.length > 0 ? temasRows : [['-', 'Nenhum tema registrado no período', '0', '0%']],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
    bodyStyles: { fontSize: 8, textColor: [51, 65, 85] },
    columnStyles: {
      0: { cellWidth: 15, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: 115 },
      2: { cellWidth: 26, halign: 'center' },
      3: { cellWidth: 26, halign: 'center', fontStyle: 'bold' }
    },
    margin: { left: margin, right: margin, top: contentTopMargin, bottom: 18 }
  });

  currentY = (doc as any).lastAutoTable.finalY + 10;

  // ==========================================
  // SEÇÃO 6 — DESEMPENHO POR RESPONSÁVEL / TST
  // ==========================================
  checkPageBreak(35);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('6. DESEMPENHO POR RESPONSÁVEL / TST', margin, currentY);
  currentY += 6;

  const respRows = (metricas.responsaveisOrdenados || []).map((r: any) => [
    r.responsavel,
    String(r.total),
    `${r.convencionaisQtd} conv. / ${r.geraisQtd} ger.`,
    r.duracaoMediaConv !== null ? `${r.duracaoMediaConv} min` : 'N/D',
    String(r.dentroMetaConv),
    `${r.percMetaConv}%`,
    r.duracaoMediaGeral !== null ? `${r.duracaoMediaGeral} min` : 'N/D',
    String(r.participantesTotal)
  ]);

  (doc as any).autoTable({
    startY: currentY,
    head: [['Responsável / TST', 'Total', 'Conv./Geral', 'Média Conv.', 'Na Meta', '% Meta', 'Média Geral', 'Partic.']],
    body: respRows.length > 0 ? respRows : [['-', '0', '0/0', 'N/D', '0', '0%', 'N/D', '0']],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.5 },
    bodyStyles: { fontSize: 7.5, textColor: [51, 65, 85] },
    columnStyles: {
      0: { cellWidth: 46, fontStyle: 'bold' },
      1: { cellWidth: 14, halign: 'center' },
      2: { cellWidth: 26, halign: 'center' },
      3: { cellWidth: 22, halign: 'center' },
      4: { cellWidth: 16, halign: 'center' },
      5: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
      6: { cellWidth: 22, halign: 'center' },
      7: { cellWidth: 18, halign: 'center' }
    },
    margin: { left: margin, right: margin, top: contentTopMargin, bottom: 18 }
  });

  currentY = (doc as any).lastAutoTable.finalY + 10;

  // ==========================================
  // SEÇÃO 7 — HISTÓRICO DETALHADO DOS DIÁLOGOS
  // ==========================================
  checkPageBreak(40);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('7. HISTÓRICO DETALHADO DOS DIÁLOGOS', margin, currentY);
  currentY += 6;

  const historicoRows = ddsPorCarteira.map((item: any) => {
    const dataFmt = item.data ? formatarDataApenas(item.data) : '-';
    const modalidade = item.isGeral ? 'DDPS Geral' : 'Convencional';
    const responsavel = item.responsavel || '-';
    const tema = item.tema || '-';
    const terminoReal = item.horarioFinalizacao ? formatarHorarioExibicao(item.horarioFinalizacao) : 'Em aberto';
    const duracaoStr = item.duracaoMinutos !== null && item.duracaoMinutos !== undefined ? `${item.duracaoMinutos} min` : 'N/D';
    const particQtd = String(item.participantesQtd || item.participantes?.length || 0);
    const classificacaoLabel = item.classificacao === 'DENTRO_DA_META' ? 'Dentro da Meta' : item.classificacao === 'EXCESSIVA' ? 'Duração Excessiva' : item.classificacao === 'GERAL' ? 'DDPS Geral' : 'Indisponível';

    return [
      dataFmt,
      modalidade,
      responsavel,
      tema,
      '07:00',
      terminoReal,
      duracaoStr,
      particQtd,
      classificacaoLabel
    ];
  });

  (doc as any).autoTable({
    startY: currentY,
    head: [['Data', 'Modalidade', 'Responsável', 'Tema', 'Início', 'Assinatura Final', 'Duração', 'Partic.', 'Classificação']],
    body: historicoRows.length > 0 ? historicoRows : [['-', '-', '-', 'Nenhum registro encontrado', '-', '-', '-', '-', '-']],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.5 },
    bodyStyles: { fontSize: 7, textColor: [51, 65, 85] },
    columnStyles: {
      0: { cellWidth: 20, halign: 'center' },
      1: { cellWidth: 22, halign: 'center' },
      2: { cellWidth: 32 },
      3: { cellWidth: 40 },
      4: { cellWidth: 15, halign: 'center' },
      5: { cellWidth: 18, halign: 'center' },
      6: { cellWidth: 16, halign: 'center', fontStyle: 'bold' },
      7: { cellWidth: 12, halign: 'center' },
      8: { cellWidth: 27, halign: 'center', fontStyle: 'bold' }
    },
    margin: { left: margin, right: margin, top: contentTopMargin, bottom: 18 },
    rowPageBreak: 'avoid'
  });

  // ==========================================
  // CABEÇALHO INSTITUCIONAL E RODAPÉ PADRONIZADOS EM TODAS AS PÁGINAS
  // ==========================================
  const pageCount = (doc as any).internal.getNumberOfPages();
  const periodoTexto = filtroPeriodo === 'todos' ? 'Todos os Períodos' : filtroPeriodo.toUpperCase();
  const responsavelTexto = filtroResponsavel === 'todos' ? 'Todos os Responsáveis' : filtroResponsavel;

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);

    const topY = margin; // 14mm

    // Garante Fundo Branco no topo
    doc.setFillColor(255, 255, 255);
    doc.rect(margin - 2, topY - 2, usableWidth + 4, headerHeight + 2, 'F');

    // Linha 1 Superior: Identificação institucional e identificação do documento (DDPS)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85); // Slate 700
    doc.text('SISTEMA DE SEGURANÇA DO TRABALHO', margin, topY + 4);
    doc.text('DOCUMENTO OFICIAL — DDPS', pageWidth - margin, topY + 4, { align: 'right' });

    // Linha 2 Central: Título Central DIÁLOGO DIÁRIO PARTICIPATIVO DE SEGURANÇA
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42); // Slate 900
    doc.text('DIÁLOGO DIÁRIO PARTICIPATIVO DE SEGURANÇA', pageWidth / 2, topY + 11, { align: 'center' });

    // Linha 3 Inferior: Data | Unidade / Local | Responsável
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105); // Slate 600
    const infoLinhaInferior = `${carteiraNorm}   •   Período: ${periodoTexto}   •   Responsável: ${responsavelTexto}`;
    doc.text(infoLinhaInferior, pageWidth / 2, topY + 17, { align: 'center' });

    // Linha Divisória Discreta
    doc.setDrawColor(203, 213, 225); // Slate 300
    doc.setLineWidth(0.4);
    doc.line(margin, topY + 21, pageWidth - margin, topY + 21);

    // ==========================================
    // RODAPÉ DISCRETO DO PDF
    // ==========================================
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139); // Slate 500
    doc.text(
      `DDPS Gerencial • Sistema de Diálogo Diário Participativo de Segurança`,
      margin,
      pageHeight - 10
    );
    doc.text(
      `Página ${i} de ${pageCount}`,
      pageWidth - margin,
      pageHeight - 10,
      { align: 'right' }
    );
    doc.setDrawColor(226, 232, 240); // Slate 200
    doc.setLineWidth(0.3);
    doc.line(margin, pageHeight - 14, pageWidth - margin, pageHeight - 14);
  }

  // Salva o PDF com nome profissional contendo a carteira
  const nomeArquivo = `Relatorio_Gerencial_DDPS_${slugCarteira(carteiraNorm)}_${new Date().toISOString().substring(0, 10)}.pdf`;
  doc.save(nomeArquivo);
}
