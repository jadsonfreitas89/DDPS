import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, ShieldCheck, MapPin, User, Calendar, Clock, Lock, PenTool, Save, Loader2, Briefcase } from 'lucide-react';
import { DDPSStatus, DDS, Funcionario, Usuario, CarteiraDDPS } from '../types';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { Textarea } from '../components/Textarea';
import { SignaturePad } from '../components/SignaturePad';
import { formatarDataApenas, formatarHoraApenas } from '../utils/dateFormatter';
import { OPCOES_CARTEIRA, normalizarCarteira } from '../utils/carteiraUtils';

interface NewDDSViewProps {
  status: DDPSStatus | null;
  currentUser?: Usuario | null;
  initialData?: Partial<DDS> | null;
  onUpdateResponsavelSHE?: (nome: string) => Promise<{ sucesso: boolean; erro?: string }>;
  onCancel: () => void;
  onSubmit: (formData: {
    idDDS?: string;
    tema: string;
    conteudo: string;
    local: string;
    responsavel: string;
    carteira: CarteiraDDPS;
    observacoes?: string;
    encarregadoId?: string;
    encarregadoNome?: string;
    assinaturaEncarregado?: string;
  }) => Promise<void>;
  isLoading?: boolean;
  funcionarios: Funcionario[];
}

export const NewDDSView: React.FC<NewDDSViewProps> = ({
  status,
  currentUser = null,
  initialData = null,
  onUpdateResponsavelSHE,
  onCancel,
  onSubmit,
  isLoading = false,
  funcionarios
}) => {
  const isAdmin = String(currentUser?.perfil || '').toUpperCase() === 'ADMIN';
  const responsavelSheOficial = status?.responsavelPadrao || 'Engenharia / SESMT';
  const isEditing = Boolean(initialData?.idDDS);

  const [carteira, setCarteira] = useState<CarteiraDDPS | ''>(
    normalizarCarteira(initialData?.carteira)
  );
  const [tema, setTema] = useState(initialData?.tema || '');
  const [conteudo, setConteudo] = useState(initialData?.conteudo || '');
  const [local, setLocal] = useState(initialData?.local || '');
  const [responsavel, setResponsavel] = useState(
    initialData?.responsavel || responsavelSheOficial
  );
  // Campo livre manual para o Responsável pelo DDS (armazenado em encarregadoNome por compatibilidade)
  const [responsavelDDSNome, setResponsavelDDSNome] = useState(
    initialData?.encarregadoNome || ''
  );
  const [assinaturaResponsavel, setAssinaturaResponsavel] = useState(
    initialData?.assinaturaEncarregado || ''
  );
  const [showSignaturePad, setShowSignaturePad] = useState(false);
  const [observacoes, setObservacoes] = useState(initialData?.observacoes || '');

  const [savingDefaultSHE, setSavingDefaultSHE] = useState(false);
  const [sheFeedback, setSheFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Mantém preenchimento automático do Responsável SHE oficial para não-ADM e quando o status carrega
  useEffect(() => {
    if (!isAdmin) {
      setResponsavel(initialData?.responsavel && isEditing ? initialData.responsavel : responsavelSheOficial);
    } else if (!initialData?.responsavel && !responsavel) {
      setResponsavel(responsavelSheOficial);
    }
  }, [isAdmin, responsavelSheOficial, initialData?.responsavel, isEditing]);

  // Atualiza campos se initialData mudar (ex.: voltar para editar um rascunho em andamento)
  useEffect(() => {
    if (initialData) {
      if (initialData.carteira !== undefined) setCarteira(normalizarCarteira(initialData.carteira));
      if (initialData.tema !== undefined) setTema(initialData.tema);
      if (initialData.conteudo !== undefined) setConteudo(initialData.conteudo);
      if (initialData.local !== undefined) setLocal(initialData.local);
      if (initialData.responsavel !== undefined && (isAdmin || isEditing)) {
        setResponsavel(initialData.responsavel || responsavelSheOficial);
      }
      if (initialData.encarregadoNome !== undefined) setResponsavelDDSNome(initialData.encarregadoNome);
      if (initialData.assinaturaEncarregado !== undefined) setAssinaturaResponsavel(initialData.assinaturaEncarregado);
      if (initialData.observacoes !== undefined) setObservacoes(initialData.observacoes);
    }
  }, [initialData?.idDDS]);

  const handleSetDefaultSHE = async () => {
    if (!isAdmin || !onUpdateResponsavelSHE) return;
    const nomeLimpo = responsavel.replace(/\s+/g, ' ').trim();
    if (!nomeLimpo) {
      setSheFeedback({ type: 'err', text: 'Informe o nome do Responsável SHE antes de definir como padrão.' });
      return;
    }
    setSavingDefaultSHE(true);
    setSheFeedback(null);
    try {
      const res = await onUpdateResponsavelSHE(nomeLimpo);
      if (res.sucesso) {
        setResponsavel(nomeLimpo);
        setSheFeedback({ type: 'ok', text: 'Responsável SHE padrão salvo para os próximos registros.' });
      } else {
        setSheFeedback({ type: 'err', text: res.erro || 'Não foi possível salvar o Responsável SHE padrão.' });
      }
    } catch (err: any) {
      setSheFeedback({ type: 'err', text: err?.message || 'Erro ao salvar Responsável SHE padrão.' });
    } finally {
      setSavingDefaultSHE(false);
    }
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!carteira) {
      newErrors.carteira = 'Selecione obrigatoriamente a carteira (Carteira Maior ou Carteira Menor) para iniciar o DDPS.';
    }
    if (!tema.trim()) {
      newErrors.tema = 'O tema do DDS é obrigatório.';
    }
    if (!conteudo.trim()) {
      newErrors.conteudo = 'O conteúdo programático é obrigatório.';
    }
    if (!local.trim()) {
      newErrors.local = 'O local de realização é obrigatório.';
    }
    const respSHEFinal = isAdmin ? responsavel.trim() : responsavelSheOficial;
    if (!respSHEFinal) {
      newErrors.responsavel = 'O Responsável SHE pelo DDS é obrigatório.';
    }
    if (!responsavelDDSNome.trim()) {
      newErrors.responsavelDDSNome = 'Informe manualmente o nome do Responsável pelo DDS.';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleContinue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate() || !carteira) return;

    const respSHEFinal = isAdmin ? responsavel.trim() : (isEditing && initialData?.responsavel ? initialData.responsavel : responsavelSheOficial);

    await onSubmit({
      idDDS: initialData?.idDDS,
      tema: tema.trim(),
      conteudo: conteudo.trim(),
      local: local.trim(),
      responsavel: respSHEFinal,
      carteira,
      observacoes: observacoes.trim() || undefined,
      encarregadoId: '',
      encarregadoNome: responsavelDDSNome.trim(),
      assinaturaEncarregado: assinaturaResponsavel || undefined
    });
  };

  const funcionariosAtivos = funcionarios.filter((f) => {
    const act = f.ativo;
    if (typeof act === 'boolean') return act;
    if (typeof act === 'string') {
      const lower = act.toLowerCase().trim();
      return lower === 'true' || lower === 'ativo' || lower === 'sim' || lower === 's';
    }
    return false;
  });

  return (
    <div className="w-full max-w-2xl mx-auto flex flex-col gap-6 pb-12 animate-fadeIn">
      {/* Botão de Retorno e Título */}
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="md"
          onClick={onCancel}
          leftIcon={<ArrowLeft className="w-5 h-5 text-gray-700" />}
          className="shrink-0 bg-white border-gray-300 text-gray-700"
        >
          Voltar
        </Button>
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1C1E] tracking-tight">
            {isEditing ? 'Editar Diálogo (DDS)' : 'Novo Diálogo (DDS)'}
          </h1>
          <p className="text-xs sm:text-sm text-gray-500">
            {isEditing
              ? `Atualizando o registro ${initialData?.idDDS}`
              : 'Preencha os dados do DDS para liberar a lista de presença'}
          </p>
        </div>
      </div>

      <form onSubmit={handleContinue} className="flex flex-col gap-5">
        {/* Bloco 1: Campos Automáticos do Backend (Somente Leitura) */}
        <div className="bg-white rounded-3xl p-5 sm:p-6 border border-gray-200 shadow-2xs flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-gray-100 pb-2.5">
            <span className="text-xs font-bold uppercase tracking-wider text-yellow-800 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-yellow-600" />
              Parâmetros do Registro
            </span>
            <span className="text-[11px] text-gray-400 font-medium">
              Somente leitura
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Data"
              value={initialData?.data ? formatarDataApenas(initialData.data) : (status?.data ? formatarDataApenas(status.data) : 'Carregando...')}
              isReadOnly
              leftIcon={<Calendar className="w-4 h-4 text-gray-400" />}
            />

            <Input
              label="Dia da semana"
              value={initialData?.diaSemana || status?.diaSemana || 'Carregando...'}
              isReadOnly
            />

            <Input
              label="Horário"
              value={initialData?.horario ? formatarHoraApenas(initialData.horario) : (status?.horario ? formatarHoraApenas(status.horario) : 'Carregando...')}
              isReadOnly
              leftIcon={<Clock className="w-4 h-4 text-gray-400" />}
            />
          </div>
        </div>

        {/* Bloco 2: Informações do Diálogo */}
        <div className="bg-white rounded-3xl p-6 sm:p-7 border border-gray-200 shadow-xs flex flex-col gap-5">
          <div className="border-b border-gray-100 pb-3">
            <h2 className="text-lg font-bold text-[#1A1C1E]">
              Informações do Diálogo
            </h2>
            <p className="text-xs text-gray-500">
              Campos com (*) são de preenchimento obrigatório para conformidade
            </p>
          </div>

          {/* Carteira (Obrigatória: Carteira Maior ou Carteira Menor) */}
          <div className="flex flex-col gap-2" id="carteira-ddps-container">
            <label className="text-sm font-bold text-gray-700 flex items-center gap-1.5">
              <Briefcase className="w-4 h-4 text-yellow-700" />
              Carteira do DDPS <span className="text-red-500">*</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {OPCOES_CARTEIRA.map((opcao) => {
                const isSelected = carteira === opcao;
                const isMaior = opcao === 'Carteira Maior';
                return (
                  <button
                    key={opcao}
                    type="button"
                    id={isMaior ? 'btn-carteira-maior' : 'btn-carteira-menor'}
                    onClick={() => {
                      setCarteira(opcao);
                      if (errors.carteira) setErrors({ ...errors, carteira: '' });
                    }}
                    className={`p-3.5 rounded-2xl border-2 text-left transition-all flex items-center justify-between gap-2 ${
                      isSelected
                        ? isMaior
                          ? 'border-blue-600 bg-blue-50 text-blue-950 ring-2 ring-blue-500/20 shadow-2xs'
                          : 'border-purple-600 bg-purple-50 text-purple-950 ring-2 ring-purple-500/20 shadow-2xs'
                        : errors.carteira
                          ? 'border-red-300 bg-red-50/30 text-gray-800 hover:border-red-400'
                          : 'border-gray-200 bg-gray-50/60 text-gray-800 hover:border-gray-400 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`w-3 h-3 rounded-full shrink-0 ${
                          isSelected
                            ? isMaior
                              ? 'bg-blue-600'
                              : 'bg-purple-600'
                            : 'bg-gray-300'
                        }`}
                      />
                      <span className="text-sm font-extrabold">{opcao}</span>
                    </div>
                    {isSelected && (
                      <CheckCircle2
                        className={`w-5 h-5 shrink-0 ${isMaior ? 'text-blue-600' : 'text-purple-600'}`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
            {errors.carteira ? (
              <span className="text-xs text-red-500 font-medium">{errors.carteira}</span>
            ) : (
              <p className="text-[11px] text-gray-400">
                Selecione uma das opções para manter os registros e PDFs separados sem misturar informações.
              </p>
            )}
          </div>

          {/* Tema */}
          <Input
            label="Tema"
            required
            value={tema}
            onChange={(e) => {
              setTema(e.target.value);
              if (errors.tema) setErrors({ ...errors, tema: '' });
            }}
            placeholder="Ex: Trabalho em Altura, Bloqueio LOTO, Uso de EPI..."
            error={errors.tema}
          />

          {/* Conteúdo Programático */}
          <Textarea
            label="Conteúdo Programático"
            required
            rows={5}
            value={conteudo}
            onChange={(e) => {
              setConteudo(e.target.value);
              if (errors.conteudo) setErrors({ ...errors, conteudo: '' });
            }}
            placeholder="Descreva detalhadamente os pontos de segurança, procedimentos abordados, riscos identificados e medidas preventivas..."
            error={errors.conteudo}
          />

          {/* Local */}
          <Input
            label="Local"
            required
            value={local}
            onChange={(e) => {
              setLocal(e.target.value);
              if (errors.local) setErrors({ ...errors, local: '' });
            }}
            placeholder="Ex: Frente de Serviço 2, Canteiro Central, Subestação..."
            leftIcon={<MapPin className="w-4 h-4" />}
            error={errors.local}
          />

          {/* Responsável SHE pelo DDS — Controle exclusivo do Administrador */}
          <div className="flex flex-col gap-1.5" id="responsavel-she-container">
            <div className="flex items-center justify-between">
              <label className="text-sm font-bold text-gray-700 flex items-center gap-1">
                Responsável SHE pelo DDS <span className="text-red-500">*</span>
              </label>
              {!isAdmin && (
                <span className="text-[11px] font-semibold text-gray-500 flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  Definido pelo ADM
                </span>
              )}
            </div>

            {isAdmin ? (
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1">
                  <input
                    id="input-responsavel-she"
                    type="text"
                    list="lista-sugestoes-she"
                    maxLength={150}
                    value={responsavel}
                    onChange={(e) => {
                      setResponsavel(e.target.value);
                      setSheFeedback(null);
                      if (errors.responsavel) setErrors({ ...errors, responsavel: '' });
                    }}
                    placeholder="Selecione ou digite o Responsável SHE pelo DDS..."
                    className={`w-full bg-white border ${
                      errors.responsavel ? 'border-red-500 ring-1 ring-red-500' : 'border-gray-300'
                    } rounded-xl px-4 py-3 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-[#0066FF] transition-all`}
                  />
                  <datalist id="lista-sugestoes-she">
                    {funcionariosAtivos.map((f) => (
                      <option key={f.id || f.idFuncionario} value={f.nome}>
                        {f.funcao || ''}
                      </option>
                    ))}
                  </datalist>
                </div>
                {onUpdateResponsavelSHE && (
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    disabled={savingDefaultSHE || !responsavel.trim()}
                    onClick={handleSetDefaultSHE}
                    leftIcon={savingDefaultSHE ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    className="shrink-0 bg-yellow-50 border-yellow-300 text-yellow-900 hover:bg-yellow-100 text-xs font-bold"
                  >
                    Salvar padrão
                  </Button>
                )}
              </div>
            ) : (
              <Input
                id="input-responsavel-she-readonly"
                value={isEditing && initialData?.responsavel ? initialData.responsavel : responsavelSheOficial}
                isReadOnly
                leftIcon={<ShieldCheck className="w-4 h-4 text-gray-400" />}
              />
            )}

            {errors.responsavel && (
              <span className="text-xs text-red-500 font-medium">{errors.responsavel}</span>
            )}
            {sheFeedback && (
              <span className={`text-xs font-medium ${sheFeedback.type === 'ok' ? 'text-emerald-700' : 'text-red-500'}`}>
                {sheFeedback.text}
              </span>
            )}
            <p className="text-[11px] text-gray-400">
              {isAdmin
                ? 'Como Administrador, você pode definir o Responsável SHE oficial. Use "Salvar padrão" para aplicar automaticamente aos novos DDS.'
                : 'Campo preenchido automaticamente conforme definição do Administrador. Somente o perfil ADM pode alterar.'}
            </p>
          </div>

          {/* Responsável pelo DDS (preenchimento manual livre + área de assinatura digital) */}
          <div className="flex flex-col gap-3" id="responsavel-dds-container">
            <Input
              id="input-responsavel-dds"
              label="Responsável pelo DDS"
              required
              maxLength={150}
              value={responsavelDDSNome}
              onChange={(e) => {
                setResponsavelDDSNome(e.target.value);
                if (errors.responsavelDDSNome) setErrors({ ...errors, responsavelDDSNome: '' });
              }}
              placeholder="Digite manualmente o nome completo do responsável pelo DDS"
              leftIcon={<User className="w-4 h-4" />}
              error={errors.responsavelDDSNome}
            />
            <p className="text-[11px] text-gray-400 -mt-1.5">
              Preenchimento manual livre — não é necessário selecionar de uma lista cadastrada.
            </p>

            {/* Área de assinatura digital vinculada ao registro */}
            <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4 flex flex-col gap-3" id="area-assinatura-responsavel-novo">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-gray-600">
                  <PenTool className="w-4 h-4 text-yellow-700" />
                  Assinatura Digital do Responsável pelo DDS
                </div>
                {assinaturaResponsavel ? (
                  <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                    Assinado
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-gray-500">
                    Pode assinar agora ou na etapa de conferência
                  </span>
                )}
              </div>

              {assinaturaResponsavel && !showSignaturePad ? (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="w-full sm:w-56 h-16 bg-white rounded-xl border border-gray-300 flex items-center justify-center p-1.5 overflow-hidden">
                    <img
                      src={assinaturaResponsavel}
                      alt="Assinatura do Responsável pelo DDS"
                      className="max-h-full object-contain"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowSignaturePad(true)}
                      className="bg-white border-gray-300 text-gray-700"
                    >
                      Refazer
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setAssinaturaResponsavel('')}
                      className="bg-white border-red-200 text-red-600 hover:bg-red-50"
                    >
                      Limpar
                    </Button>
                  </div>
                </div>
              ) : showSignaturePad ? (
                <SignaturePad
                  funcionarioNome={responsavelDDSNome.trim() || 'Responsável pelo DDS'}
                  onConfirm={(base64) => {
                    setAssinaturaResponsavel(base64);
                    setShowSignaturePad(false);
                  }}
                  onCancel={() => setShowSignaturePad(false)}
                />
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowSignaturePad(true)}
                  leftIcon={<PenTool className="w-4 h-4" />}
                  className="w-fit bg-white border-gray-300 text-gray-800 hover:bg-gray-100"
                >
                  Coletar assinatura agora
                </Button>
              )}
            </div>
          </div>

          {/* Observações */}
          <Textarea
            label="Observações (Opcional)"
            rows={3}
            value={observacoes}
            onChange={(e) => setObservacoes(e.target.value)}
            placeholder="Alguma recomendação específica de campo, condições climáticas ou dúvidas levantadas..."
          />
        </div>

        {/* Botão de Ação: CONTINUAR */}
        <div className="pt-2 flex flex-col gap-2">
          <Button
            type="submit"
            variant="primary"
            size="xl"
            fullWidth
            disabled={isLoading}
            rightIcon={<CheckCircle2 className="w-6 h-6 stroke-[3]" />}
            className="uppercase tracking-wider font-extrabold py-4"
          >
            {isLoading ? (isEditing ? 'Salvando alterações...' : 'Criando DDS...') : 'CONTINUAR'}
          </Button>

          <p className="text-center text-xs text-gray-500">
            Ao continuar, os dados serão registrados e o fluxo seguirá para a lista de presença. Você pode registrar mais de um DDPS no mesmo dia.
          </p>
        </div>
      </form>
    </div>
  );
};

