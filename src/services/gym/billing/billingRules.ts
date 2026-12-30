/** Depois da última etapa, o item ainda espera este tempo na fila. */
export const BILLING_TAIL_DAYS = 7;

export function daysBetween(fromYmd: string, toYmd: string): number {
    return Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / 86_400_000);
}

export function normalizeStages(stages: number[]): number[] {
    return [...new Set(stages)].sort((a, b) => a - b);
}

/**
 * Etapa que deve aparecer agora, ou null.
 * Se várias etapas passaram sem envio, mostra só a mais recente.
 */
export function currentStage(stages: number[], offset: number, lastHandled: number | null): number | null {
    const sorted = normalizeStages(stages);
    const last = sorted[sorted.length - 1];
    if (last === undefined || offset > last + BILLING_TAIL_DAYS) return null;
    const reached = sorted.filter((s) => s <= offset).pop();
    if (reached === undefined) return null;
    return lastHandled !== null && lastHandled >= reached ? null : reached;
}

export type BillingKind = 'PAYMENT' | 'PLAN';

const brDate = (ymd: string) => ymd.split('-').reverse().join('/');
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function when(offset: number, ymd: string) {
    if (offset === 0) return 'vence hoje';
    if (offset === -1) return 'vence amanhã';
    return offset < 0 ? `vence em ${brDate(ymd)}` : `venceu em ${brDate(ymd)}`;
}

export type BillingTemplateKey = 'upcoming' | 'overdue' | 'plan';
export type BillingTemplates = Record<BillingTemplateKey, string>;

const HELLO = 'Oi {nome}! Aqui é da {academia}. Passando para lembrar que';

export const DEFAULT_TEMPLATES: BillingTemplates = {
    upcoming: `${HELLO} sua mensalidade de {valor} {vencimento}. Qualquer dúvida, é só chamar.`,
    overdue: `${HELLO} sua mensalidade de {valor} {vencimento}. Se já pagou, pode desconsiderar esta mensagem.`,
    plan: `${HELLO} seu plano {vencimento}. Quer renovar?`,
};

const COMMON_VARS = ['nome', 'academia', 'data', 'vencimento'];
export const TEMPLATE_VARS: Record<BillingTemplateKey, string[]> = {
    upcoming: [...COMMON_VARS, 'valor'],
    overdue: [...COMMON_VARS, 'valor'],
    plan: [...COMMON_VARS, 'plano'],
};

const PLACEHOLDER = /\{([^{}]*)\}/g;

export function unknownPlaceholders(key: BillingTemplateKey, template: string): string[] {
    return [...template.matchAll(PLACEHOLDER)].map((m) => m[1]!).filter((v) => !TEMPLATE_VARS[key].includes(v));
}

/** Texto vazio ou igual ao padrão vira null, para continuar acompanhando o padrão. */
export function templateToStore(key: BillingTemplateKey, template: string): string | null {
    const text = template.trim();
    return !text || text === DEFAULT_TEMPLATES[key] ? null : text;
}

export function billingMessage(input: {
    kind: BillingKind;
    memberName: string;
    gymName: string;
    dueYmd: string;
    offset: number;
    amount: number | null;
    planName?: string | null;
    templates?: BillingTemplates;
}): string {
    const key: BillingTemplateKey = input.kind === 'PLAN' ? 'plan' : input.offset > 0 ? 'overdue' : 'upcoming';
    const vars: Record<string, string> = {
        nome: input.memberName.trim().split(/\s+/)[0] ?? input.memberName,
        academia: input.gymName,
        data: brDate(input.dueYmd),
        vencimento: when(input.offset, input.dueYmd),
        valor: brl(input.amount ?? 0),
        plano: input.planName || 'atual',
    };
    const template = (input.templates ?? DEFAULT_TEMPLATES)[key];
    // Uma única passada: chaves dentro do nome do aluno não são substituídas.
    return template.replace(PLACEHOLDER, (all, v: string) => (TEMPLATE_VARS[key].includes(v) ? vars[v]! : all));
}
