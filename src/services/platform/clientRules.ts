export const CLIENTS_PAGE_SIZE = 20;

export interface ListClientsQuery {
    page?: number;
    search?: string;
    status?: 'active' | 'disabled';
}

/**
 * Uma assinatura vinculada ao Stripe pode voltar a cobrar mesmo marcada como EXPIRED (ex.: pagamento atrasado).
 * O webhook limpa o vínculo quando ela é encerrada.
 */
export function hasLiveStripeSubscription(
    sub: { stripeSubscriptionId: string | null; status: string } | null
): boolean {
    return Boolean(sub?.stripeSubscriptionId) && sub?.status !== 'CANCELLED';
}

export function confirmsName(typed: string, name: string): boolean {
    return typed.trim() === name.trim();
}

/** Escapa os curingas do LIKE para que "_" e "%" sejam buscados literalmente. */
export function escapeLike(text: string): string {
    return text.replace(/[\\%_]/g, '\\$&');
}
