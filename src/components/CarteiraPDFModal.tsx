import React, { useEffect, useState } from 'react';
import { Briefcase, FileDown, X, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { CarteiraDDPS } from '../types';
import { OPCOES_CARTEIRA } from '../utils/carteiraUtils';
import { Button } from './Button';

interface CarteiraPDFModalProps {
  isOpen: boolean;
  title?: string;
  description?: string;
  counts?: {
    maior: number;
    menor: number;
    semCarteira?: number;
  };
  /** Quando o registro individual já possui uma carteira gravada, trava a outra opção para impedir mistura. */
  lockedCarteira?: CarteiraDDPS | '';
  isLoading?: boolean;
  onConfirm: (carteira: CarteiraDDPS) => void | Promise<void>;
  onCancel: () => void;
}

export const CarteiraPDFModal: React.FC<CarteiraPDFModalProps> = ({
  isOpen,
  title = 'Selecionar Carteira para o PDF',
  description = 'Para não misturar informações, selecione obrigatoriamente qual carteira deseja incluir no documento PDF.',
  counts,
  lockedCarteira = '',
  isLoading = false,
  onConfirm,
  onCancel
}) => {
  const [selected, setSelected] = useState<CarteiraDDPS | null>(null);

  useEffect(() => {
    if (isOpen) {
      // Sempre exige seleção explícita do usuário ao abrir o modal
      setSelected(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const getCountFor = (opcao: CarteiraDDPS): number | undefined => {
    if (!counts) return undefined;
    return opcao === 'Carteira Maior' ? counts.maior : counts.menor;
  };

  const selectedCount = selected ? getCountFor(selected) : undefined;
  const isSelectedEmpty = selectedCount !== undefined && selectedCount === 0;
  const canConfirm = Boolean(selected) && !isSelectedEmpty && !isLoading;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="carteira-pdf-modal-title"
    >
      <div className="w-full max-w-md bg-white rounded-3xl border border-gray-200 shadow-2xl p-6 flex flex-col gap-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-yellow-100 border border-yellow-200 text-yellow-800 flex items-center justify-center shrink-0">
              <Briefcase className="w-5 h-5" />
            </div>
            <div>
              <h3 id="carteira-pdf-modal-title" className="text-lg font-extrabold text-[#1A1C1E] leading-tight">
                {title}
              </h3>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mt-0.5">
                Seleção obrigatória
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isLoading}
            className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-gray-600 leading-relaxed">
          {description}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {OPCOES_CARTEIRA.map((opcao) => {
            const isSelected = selected === opcao;
            const isLockedOut = Boolean(lockedCarteira && lockedCarteira !== opcao);
            const qtd = getCountFor(opcao);
            const isMaior = opcao === 'Carteira Maior';

            return (
              <button
                key={opcao}
                type="button"
                disabled={isLockedOut || isLoading}
                onClick={() => setSelected(opcao)}
                className={`p-4 rounded-2xl border-2 text-left transition-all flex flex-col gap-2 relative ${
                  isLockedOut
                    ? 'opacity-40 cursor-not-allowed bg-gray-50 border-gray-200 text-gray-400'
                    : isSelected
                      ? isMaior
                        ? 'border-blue-600 bg-blue-50 text-blue-950 shadow-sm ring-2 ring-blue-500/20'
                        : 'border-purple-600 bg-purple-50 text-purple-950 shadow-sm ring-2 ring-purple-500/20'
                      : 'border-gray-200 bg-white hover:border-gray-400 text-gray-800 hover:bg-gray-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      isLockedOut
                        ? 'bg-gray-300'
                        : isMaior
                          ? 'bg-blue-600'
                          : 'bg-purple-600'
                    }`}
                  />
                  {isSelected && (
                    <CheckCircle2
                      className={`w-4 h-4 ${isMaior ? 'text-blue-600' : 'text-purple-600'}`}
                    />
                  )}
                </div>
                <span className="text-sm font-extrabold">{opcao}</span>
                {qtd !== undefined && (
                  <span
                    className={`text-xs font-bold ${
                      qtd === 0 ? 'text-amber-700' : 'text-gray-500'
                    }`}
                  >
                    {qtd === 0
                      ? '0 registros'
                      : qtd === 1
                        ? '1 registro'
                        : `${qtd} registros`}
                  </span>
                )}
                {isLockedOut && (
                  <span className="text-[10px] font-semibold text-gray-400">
                    Registro pertence à {lockedCarteira}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {counts && counts.semCarteira && counts.semCarteira > 0 ? (
          <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 text-xs text-gray-600 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-gray-500 shrink-0 mt-0.5" />
            <span>
              Existem <strong>{counts.semCarteira}</strong> registro(s) antigo(s) sem carteira definida que não serão misturados nos relatórios por carteira.
            </span>
          </div>
        ) : null}

        {isSelectedEmpty && selected && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Não há registros de <strong>{selected}</strong> neste período. Selecione a outra carteira ou registre um DDPS para ela antes de gerar o PDF.
            </span>
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={onCancel}
            disabled={isLoading}
            className="sm:flex-1 bg-white border-gray-300 text-gray-700"
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={!canConfirm}
            onClick={() => {
              if (canConfirm && selected) {
                onConfirm(selected);
              }
            }}
            leftIcon={<FileDown className="w-4 h-4" />}
            className="sm:flex-1 font-extrabold uppercase tracking-wider text-xs"
          >
            {isLoading ? 'Gerando PDF...' : 'Gerar PDF'}
          </Button>
        </div>
      </div>
    </div>
  );
};
