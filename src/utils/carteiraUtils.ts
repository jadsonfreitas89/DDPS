import { CarteiraDDPS, DDS } from '../types';

export const OPCOES_CARTEIRA: readonly CarteiraDDPS[] = [
  'Carteira Maior',
  'Carteira Menor'
] as const;

export function normalizarCarteira(val?: unknown): CarteiraDDPS | '' {
  if (val === undefined || val === null) return '';
  const limpo = String(val)
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (limpo === 'carteira maior') return 'Carteira Maior';
  if (limpo === 'carteira menor') return 'Carteira Menor';
  return '';
}

export function isCarteiraValida(val?: unknown): val is CarteiraDDPS {
  return normalizarCarteira(val) !== '';
}

export function contarPorCarteira<T extends Pick<DDS, 'carteira'>>(lista: T[]): {
  maior: number;
  menor: number;
  semCarteira: number;
} {
  let maior = 0;
  let menor = 0;
  let semCarteira = 0;

  for (const item of lista) {
    const c = normalizarCarteira(item.carteira);
    if (c === 'Carteira Maior') maior++;
    else if (c === 'Carteira Menor') menor++;
    else semCarteira++;
  }

  return { maior, menor, semCarteira };
}

export function filtrarDDSPorCarteira<T extends Pick<DDS, 'carteira'>>(
  lista: T[],
  carteira: CarteiraDDPS
): T[] {
  const alvo = normalizarCarteira(carteira);
  if (!alvo) return [];
  return lista.filter((item) => normalizarCarteira(item.carteira) === alvo);
}

export function slugCarteira(carteira: CarteiraDDPS): string {
  return carteira === 'Carteira Maior' ? 'Carteira_Maior' : 'Carteira_Menor';
}

export function getCarteiraBadgeClasses(carteira?: string): string {
  const norm = normalizarCarteira(carteira);
  if (norm === 'Carteira Maior') {
    return 'bg-blue-100 text-blue-800 border border-blue-200';
  }
  if (norm === 'Carteira Menor') {
    return 'bg-purple-100 text-purple-800 border border-purple-200';
  }
  return 'bg-gray-100 text-gray-600 border border-gray-200';
}

export function getCarteiraDarkBadgeClasses(carteira?: string): string {
  const norm = normalizarCarteira(carteira);
  if (norm === 'Carteira Maior') {
    return 'bg-blue-500/20 text-blue-300 border border-blue-500/40';
  }
  if (norm === 'Carteira Menor') {
    return 'bg-purple-500/20 text-purple-300 border border-purple-500/40';
  }
  return 'bg-slate-800 text-slate-400 border border-slate-700';
}
