import React, { useState } from 'react';
import { Plus, CheckCircle2, RefreshCw, FileDown, Calendar, FileText, WifiOff, CloudUpload, AlertTriangle } from 'lucide-react';
import { DDPSStatus, DDS, CarteiraDDPS } from '../types';
import { Button } from '../components/Button';
import { DDSWeekCard } from '../components/DDSWeekCard';
import { CarteiraPDFModal } from '../components/CarteiraPDFModal';
import { gerarPDFSemanalDDPS } from '../utils/pdfGenerator';
import { contarPorCarteira } from '../utils/carteiraUtils';
import { getIntervaloSemanaTexto, getSemanaNumero } from '../utils/weekUtils';
import { useSyncState } from '../hooks/useSyncState';

interface HomeViewProps {
  status: DDPSStatus | null;
  ddsSemana: DDS[];
  onNovoDDS: () => void;
  onViewDDS: (dds: DDS) => void;
  onConsultarSemanas: () => void;
  onSync: () => void;
  isSyncing: boolean;
  activeDDS?: DDS | null;
  onContinuarDDS?: () => void;
  onDescartarRascunho?: () => void;
}

const DIAS_DA_SEMANA = [
  { nome: 'Domingo', diaCurto: 'Domingo', numero: 0 },
  { nome: 'Segunda-feira', diaCurto: 'Segunda', numero: 1 },
  { nome: 'Terça-feira', diaCurto: 'Terça', numero: 2 },
  { nome: 'Quarta-feira', diaCurto: 'Quarta', numero: 3 },
  { nome: 'Quinta-feira', diaCurto: 'Quinta', numero: 4 },
  { nome: 'Sexta-feira', diaCurto: 'Sexta', numero: 5 },
  { nome: 'Sábado', diaCurto: 'Sábado', numero: 6 }
];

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

function isStatusConcluido(status?: string): boolean {
  if (!status) return false;
  const s = normalizarTexto(status);
  return s === 'realizado' || s === 'finalizado' || s === 'concluido';
}

export const HomeView: React.FC<HomeViewProps> = ({
  status,
  ddsSemana,
  onNovoDDS,
  onViewDDS,
  onConsultarSemanas,
  onSync,
  isSyncing,
  activeDDS,
  onContinuarDDS,
  onDescartarRascunho
}) => {
  const { syncState, syncNow } = useSyncState();
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [showCarteiraModal, setShowCarteiraModal] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const hoje = new Date();
  const intervaloAtualTexto = getIntervaloSemanaTexto(hoje);
  const semanaAtualNumero = status?.semana || getSemanaNumero(hoje);

  const countsCarteiraSemana = contarPorCarteira(ddsSemana);

  const handleConfirmarPDFSemanal = async (carteira: CarteiraDDPS) => {
    if (isGeneratingPdf) return;
    setIsGeneratingPdf(true);
    setPdfError(null);
    try {
      await gerarPDFSemanalDDPS(status, ddsSemana, carteira);
      setShowCarteiraModal(false);
    } catch (err: any) {
      console.error('Erro ao gerar PDF semanal:', err);
      setPdfError(err?.message || 'Não foi possível gerar o PDF semanal.');
      setShowCarteiraModal(false);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Mapeia TODOS os DDS de cada dia da semana (Domingo a Sábado) — permite 2 ou mais DDPS no mesmo dia
  const diasComDDS = DIAS_DA_SEMANA.map((dia) => {
    const ddsDoDia = ddsSemana.filter((d) => {
      if (d.diaSemanaNumero !== undefined && d.diaSemanaNumero !== null && !isNaN(Number(d.diaSemanaNumero))) {
        const num = Number(d.diaSemanaNumero);
        if (num === dia.numero || (dia.numero === 0 && num === 7)) {
          return true;
        }
      }

      if (d.diaSemana) {
        const ddsDiaLimpo = normalizarTexto(d.diaSemana);
        const alvoDiaLimpo = normalizarTexto(dia.diaCurto);
        if (ddsDiaLimpo && alvoDiaLimpo && (ddsDiaLimpo.includes(alvoDiaLimpo) || alvoDiaLimpo.includes(ddsDiaLimpo))) {
          return true;
        }
      }

      if (d.data) {
        try {
          const dataStr = String(d.data).trim();
          const brMatch = dataStr.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
          if (brMatch) {
            const dtBr = new Date(Number(brMatch[3]), Number(brMatch[2]) - 1, Number(brMatch[1]));
            if (!isNaN(dtBr.getTime()) && dtBr.getDay() === dia.numero) {
              return true;
            }
          } else {
            const dt = new Date(dataStr);
            if (!isNaN(dt.getTime())) {
              const dayNum = dt.getUTCDay();
              if (dayNum === dia.numero) {
                return true;
              }
            }
          }
        } catch {
          // Ignora erro
        }
      }

      return false;
    });

    const isToday = status?.diaSemanaNumero !== undefined
      ? Number(status.diaSemanaNumero) === dia.numero || (dia.numero === 0 && Number(status.diaSemanaNumero) === 7)
      : status?.diaSemana
        ? normalizarTexto(status.diaSemana).includes(normalizarTexto(dia.diaCurto))
        : false;

    return {
      ...dia,
      dds: ddsDoDia[0],
      ddsList: ddsDoDia,
      isToday
    };
  });

  const ddsHojeList = (diasComDDS.find((d) => d.isToday)?.ddsList || []).filter((d) => isStatusConcluido(d.status));
  const hojeConcluido = ddsHojeList.length > 0;

  const ddsRealizadosTotal = ddsSemana.filter(
    (d) => isStatusConcluido(d.status)
  ).length;
  const diasConcluidosTotal = diasComDDS.filter(
    (d) => d.ddsList.some((item) => isStatusConcluido(item.status))
  ).length;

  const responsavelNome = status?.responsavelPadrao || 'Engenharia / SESMT';
  const responsavelIniciais = responsavelNome
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0])
    .join('')
    .toUpperCase();

  return (
    <div className="w-full flex flex-col gap-6 pb-8 animate-fadeIn">
      {/* BANNER INFORMATIVO DE STATUS DE SINCRONIZAÇÃO E MODO OFFLINE */}
      {!syncState.isOnline ? (
        <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-amber-950">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-500/20 text-amber-700 rounded-xl shrink-0">
              <WifiOff className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-bold text-amber-950 uppercase tracking-wide">Modo Campo • Sem Conexão</p>
              <p className="text-xs text-amber-900 mt-0.5 leading-relaxed">
                Você pode registrar novos DDPS e coletar assinaturas normalmente. Os dados estão salvos com segurança no seu dispositivo e serão sincronizados automaticamente assim que a conexão retornar.
              </p>
            </div>
          </div>
          {syncState.pendingCount > 0 && (
            <span className="shrink-0 px-3 py-1 bg-amber-400 text-black text-xs font-black rounded-xl self-start sm:self-center">
              {syncState.pendingCount} pendente{syncState.pendingCount > 1 ? 's' : ''} de sincronização
            </span>
          )}
        </div>
      ) : syncState.pendingCount > 0 ? (
        <div className="p-4 bg-yellow-400/15 border border-yellow-400/40 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-yellow-950">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-yellow-400/30 text-yellow-800 rounded-xl shrink-0">
              <CloudUpload className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-bold text-yellow-950 uppercase tracking-wide">
                {syncState.pendingCount} registro{syncState.pendingCount > 1 ? 's' : ''} aguardando envio para a planilha
              </p>
              <p className="text-xs text-yellow-900 mt-0.5 leading-relaxed">
                Os diálogos foram gravados localmente no dispositivo e estão prontos para envio ao Google Sheets.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => syncNow()}
            disabled={syncState.isSyncing}
            className="bg-yellow-400 hover:bg-yellow-500 text-black font-black text-xs uppercase tracking-wider py-2.5 px-4 shadow-sm shrink-0 flex items-center justify-center gap-2 self-start sm:self-center"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncState.isSyncing ? 'animate-spin' : ''}`} />
            <span>{syncState.isSyncing ? 'Sincronizando...' : 'Sincronizar agora'}</span>
          </Button>
        </div>
      ) : null}

      {/* Grid Principal: Coluna Esquerda (Status/Ações) + Coluna Direita (Programação da Semana) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Coluna Esquerda (4 colunas em telas grandes) */}
        <section className="lg:col-span-4 flex flex-col gap-6">
          {/* Card: DDPS em Andamento (Se houver rascunho ativo) */}
          {activeDDS && (
            <div className="bg-yellow-50 border border-yellow-300 rounded-3xl p-6 shadow-sm flex flex-col gap-4 animate-fadeIn">
              <div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider bg-yellow-400 text-black rounded-full shadow-2xs">
                  <span className="w-1.5 h-1.5 bg-black rounded-full animate-ping" />
                  DDS em Andamento
                </span>
                <h3 className="text-xl font-extrabold mt-3 text-yellow-950 truncate">
                  {activeDDS.tema || 'DDS Sem Tema'}
                </h3>
                <p className="text-xs text-yellow-800 mt-1 leading-relaxed">
                  Há um rascunho em preenchimento para o dia <strong>{activeDDS.diaSemana || 'não especificado'}</strong>. Você pode continuar ou descartar para iniciar outro.
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  fullWidth
                  onClick={onContinuarDDS}
                  className="bg-yellow-400 hover:bg-yellow-500 text-black font-extrabold py-3 border-none shadow-sm uppercase tracking-wider text-xs"
                >
                  Continuar Preenchimento
                </Button>
                <button
                  type="button"
                  onClick={onDescartarRascunho}
                  className="text-xs font-bold text-red-600 hover:text-red-800 uppercase tracking-wider underline py-1 text-center"
                >
                  Descartar Rascunho
                </button>
              </div>
            </div>
          )}

          {/* Card: Status de Hoje */}
          <div className="bg-white rounded-3xl p-6 shadow-xs border border-gray-200 flex flex-col justify-between gap-4">
            <div>
              <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                Status de Hoje
              </span>
              {hojeConcluido ? (
                <div>
                  <h2 className="text-3xl font-bold mt-1 text-green-600 flex items-center gap-2">
                    Concluído
                  </h2>
                  <p className="text-sm text-gray-500 mt-2">
                    {ddsHojeList.length === 1
                      ? '1 DDPS realizado hoje com presenças coletadas. Você pode registrar outro se necessário.'
                      : `${ddsHojeList.length} DDPS realizados hoje com presenças coletadas.`}
                  </p>
                </div>
              ) : (
                <div>
                  <h2 className="text-3xl font-bold mt-1 text-red-600">
                    Pendente
                  </h2>
                  <p className="text-sm text-gray-500 mt-2">
                    Nenhum DDS registrado para esta obra hoje.
                  </p>
                </div>
              )}
            </div>

            <Button
              type="button"
              variant="primary"
              size="lg"
              fullWidth
              onClick={onNovoDDS}
              leftIcon={<Plus className="w-6 h-6 stroke-[3]" />}
              className="py-4 text-base sm:text-lg uppercase tracking-wider"
            >
              + NOVO DDS
            </Button>
          </div>

          {/* Card: Resumo da Equipe & Ações da Semana */}
          <div className="bg-white rounded-3xl p-6 shadow-xs border border-gray-200 flex flex-col">
            <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-4">
              Resumo da Equipe
            </h3>

            <div className="flex flex-col gap-3.5">
              <div className="flex justify-between items-center p-3 bg-gray-50 rounded-2xl border border-gray-100">
                <div className="min-w-0 pr-2">
                  <p className="text-xs text-gray-500 font-medium">Responsável SHE</p>
                  <p className="font-bold text-[#1A1C1E] text-sm sm:text-base truncate">
                    {responsavelNome}
                  </p>
                </div>
                <div className="w-10 h-10 bg-gray-200 rounded-full flex items-center justify-center font-bold text-gray-700 shrink-0 text-sm">
                  {responsavelIniciais || 'ES'}
                </div>
              </div>

              <div className="flex justify-between items-center p-3 bg-gray-50 rounded-2xl border border-gray-100">
                <div>
                  <p className="text-xs text-gray-500 font-medium">DDPS na Semana</p>
                  <p className="font-bold text-2xl text-[#1A1C1E]">
                    {ddsRealizadosTotal} <span className="text-xs font-semibold text-gray-400">({diasConcluidosTotal}/7 dias)</span>
                  </p>
                </div>
                <div className="w-10 h-10 rounded-full bg-yellow-100 text-yellow-700 flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
              </div>

              <div className="pt-3 border-t border-gray-100 mt-1 flex flex-col gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  fullWidth
                  disabled={isGeneratingPdf}
                  onClick={() => {
                    setPdfError(null);
                    setShowCarteiraModal(true);
                  }}
                  leftIcon={<FileDown className={`w-4 h-4 ${isGeneratingPdf ? 'animate-bounce text-yellow-600' : 'text-yellow-600'}`} />}
                  className="py-2.5 text-xs font-bold uppercase tracking-wider border-gray-300 hover:border-yellow-500 hover:bg-yellow-50/50"
                >
                  {isGeneratingPdf ? 'GERANDO PDF...' : 'FOLHA SEMANAL (PDF)'}
                </Button>
                {pdfError && (
                  <p className="text-[11px] font-medium text-red-600 leading-snug">
                    {pdfError}
                  </p>
                )}

                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  fullWidth
                  onClick={onConsultarSemanas}
                  leftIcon={<Calendar className="w-4 h-4 text-gray-700" />}
                  className="py-2.5 text-xs font-bold uppercase tracking-wider border border-gray-200 hover:bg-gray-100"
                >
                  CONSULTAR SEMANAS
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Coluna Direita: Programação da Semana Operacional Atual (8 colunas) */}
        <section className="lg:col-span-8 bg-white rounded-3xl shadow-xs border border-gray-200 overflow-hidden flex flex-col">
          <div className="p-5 sm:p-6 border-b border-gray-100 flex flex-wrap gap-3 justify-between items-center bg-gray-50/50">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-[#1A1C1E]">
                  SEMANA ATUAL
                </h3>
                <span className="px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider bg-yellow-400 text-black rounded-full shadow-2xs">
                  Semana {semanaAtualNumero}
                </span>
              </div>
              <p className="text-xs font-semibold text-gray-600 mt-0.5">
                {intervaloAtualTexto}
              </p>
            </div>
            <div className="flex items-center gap-2 sm:gap-3">
              <Button
                type="button"
                variant="secondary"
                size="md"
                disabled={isSyncing}
                onClick={onSync}
                leftIcon={<RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-yellow-600' : 'text-gray-600'}`} />}
                className="py-2 min-h-[38px] px-3.5 text-xs font-bold uppercase tracking-wider shadow-2xs"
              >
                {isSyncing ? 'SINCRONIZANDO...' : 'SINCRONIZAR'}
              </Button>
            </div>
          </div>

          <div className="p-4 sm:p-6 flex flex-col gap-3">
            {/* Se ainda não existirem DDS registrados nesta semana operacional */}
            {ddsSemana.length === 0 && (
              <div className="p-4 rounded-2xl bg-yellow-50/80 border border-yellow-200/80 text-yellow-900 flex items-center gap-3">
                <FileText className="w-5 h-5 text-yellow-700 shrink-0" />
                <p className="text-xs font-bold">
                  Nenhum DDPS registrado nesta semana.
                </p>
              </div>
            )}

            {diasComDDS.map((item) => (
              <DDSWeekCard
                key={item.nome}
                diaNome={item.nome}
                diaNumero={item.numero}
                dds={item.dds}
                ddsList={item.ddsList}
                isToday={item.isToday}
                onViewDDS={onViewDDS}
                onNovoDDSDesteDia={onNovoDDS}
              />
            ))}
          </div>
        </section>
      </div>

      {/* Rodapé: Legenda Visual de Status */}
      <footer className="p-4 bg-white rounded-2xl border border-gray-200 flex justify-center shadow-2xs">
        <div className="flex items-center gap-6 sm:gap-8 text-xs text-gray-500 uppercase font-bold tracking-wider flex-wrap justify-center">
          <span className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 bg-green-500 rounded-full"></div>
            Concluído
          </span>
          <span className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 bg-yellow-400 rounded-full"></div>
            Em Aberto
          </span>
          <span className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 bg-gray-300 rounded-full"></div>
            Planejado
          </span>
        </div>
      </footer>

      <CarteiraPDFModal
        isOpen={showCarteiraModal}
        title="Folha Semanal (PDF)"
        description="Selecione obrigatoriamente a carteira para gerar a folha semanal sem misturar os registros."
        counts={countsCarteiraSemana}
        isLoading={isGeneratingPdf}
        onConfirm={handleConfirmarPDFSemanal}
        onCancel={() => setShowCarteiraModal(false)}
      />
    </div>
  );
};
