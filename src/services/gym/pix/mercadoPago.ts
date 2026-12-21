/**
 * Cliente mínimo da API de Orders do Mercado Pago (Pix), com fetch injetável para testes.
 * Docs: https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-integration/pix
 * A resposta da order é normalizada para o formato interno MpPayment (pending/approved/cancelled).
 */
import { createHmac, timingSafeEqual } from 'crypto';

export interface MpConfig {
    /** Token global (MERCADOPAGO_ACCESS_TOKEN): só modo teste/legado. Em produção cada academia conecta a própria conta. */
    accessToken: string | null;
    webhookSecret: string | null;
    apiBase: string;
    notificationUrl: string | null;
    expirationMinutes: number;
    defaultPayerEmail: string | null;
}

/** Configuração geral do Pix (webhook, validade etc.). O token vem da academia conectada (ou do global, em teste). */
export function readMpConfig(env: NodeJS.ProcessEnv = process.env): MpConfig {
    const accessToken = env.MERCADOPAGO_ACCESS_TOKEN?.trim() || null;
    const minutes = parseInt(env.MERCADOPAGO_PIX_EXPIRATION_MINUTES ?? '', 10);
    return {
        accessToken,
        webhookSecret: env.MERCADOPAGO_WEBHOOK_SECRET?.trim() || null,
        // Só para testes locais (servidor falso). Em produção fica o padrão.
        apiBase: (env.MERCADOPAGO_API_BASE?.trim() || 'https://api.mercadopago.com').replace(/\/+$/, ''),
        notificationUrl: env.MERCADOPAGO_NOTIFICATION_URL?.trim() || null,
        // Pix do MP aceita de 30 min a 30 dias. Padrão: 3 dias (dá tempo de o aluno pagar pelo WhatsApp).
        expirationMinutes: Number.isFinite(minutes) ? Math.min(43200, Math.max(30, minutes)) : 3 * 24 * 60,
        defaultPayerEmail: env.MERCADOPAGO_PAYER_EMAIL?.trim() || null,
    };
}

export interface MpPayment {
    id: number | string;
    status: string; // pending | approved | authorized | in_process | in_mediation | rejected | cancelled | refunded | charged_back
    status_detail?: string;
    transaction_amount: number;
    external_reference?: string | null;
    date_approved?: string | null;
    date_of_expiration?: string | null;
    point_of_interaction?: {
        transaction_data?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string };
    };
}

export class MercadoPagoError extends Error {
    constructor(
        message: string,
        public status: number,
        public body?: unknown
    ) {
        super(message);
    }
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
}>;

export interface CreatePixInput {
    amount: number;
    description: string;
    externalReference: string;
    idempotencyKey: string;
    expiresAt: Date;
    payer: { email: string; firstName?: string; lastName?: string; cpf?: string | null };
}

/** Data no formato que o MP aceita: 2026-11-30T23:59:59.000-03:00 */
export function mpDate(d: Date): string {
    const local = new Date(d.getTime() - 3 * 3600_000);
    return local.toISOString().replace('Z', '-03:00');
}

/** Duração ISO 8601 aceita pela Orders API no Pix (30 min a 30 dias). */
export function expirationDuration(from: Date, until: Date): string {
    const minutes = Math.min(43200, Math.max(30, Math.round((until.getTime() - from.getTime()) / 60_000)));
    const days = Math.floor(minutes / 1440);
    const rem = minutes % 1440;
    const hours = Math.floor(rem / 60);
    const mins = rem % 60;
    let out = 'P';
    if (days) out += `${days}D`;
    if (hours || mins || !days) {
        out += 'T';
        if (hours) out += `${hours}H`;
        if (mins || (!hours && !days)) out += `${mins || 30}M`;
    }
    return out;
}

export function amountString(amount: number): string {
    return (Math.round(amount * 100) / 100).toFixed(2);
}

/** Status da Orders API → status interno usado pelo restante do Pix. */
export function mapOrderStatus(status: string | undefined): string {
    switch (status) {
        case 'processed':
            return 'approved';
        case 'action_required':
        case 'created':
        case 'processing':
            return 'pending';
        case 'canceled':
        case 'cancelled':
            return 'cancelled';
        case 'failed':
            return 'rejected';
        case 'refunded':
            return 'refunded';
        case 'charged_back':
            return 'charged_back';
        default:
            return status ?? 'pending';
    }
}

interface MpOrderPayment {
    amount?: string | number;
    status?: string;
    date_of_expiration?: string | null;
    payment_method?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string };
}

export interface MpOrder {
    id: string;
    status?: string;
    status_detail?: string;
    total_amount?: string | number;
    external_reference?: string | null;
    last_updated_date?: string | null;
    transactions?: { payments?: MpOrderPayment[] };
}

/**
 * Escolhe o que fazer com orders já existentes da mesma mensalidade.
 * A busca do MP vem da mais nova para a mais antiga.
 */
export function pickOrderForCharge(orders: MpPayment[]): {
    kind: 'approved' | 'pending' | 'none';
    order?: MpPayment;
    previousId?: string;
} {
    const approved = orders.find((o) => o.status === 'approved');
    if (approved) return { kind: 'approved', order: approved, previousId: String(approved.id) };
    const pending = orders.find((o) => o.status === 'pending');
    if (pending) return { kind: 'pending', order: pending, previousId: String(pending.id) };
    const previous = orders.find((o) => o.id);
    return { kind: 'none', previousId: previous ? String(previous.id) : undefined };
}

/** Chave estável por tentativa. Depois de uma order cancelada, o id antigo entra na chave para o MP aceitar outra. */
export function pixIdempotencyKey(paymentId: string, amount: number, previousOrderId: string | null | undefined): string {
    return `gym-pix-${paymentId}-${Math.round(amount * 100)}-${previousOrderId || 'first'}`;
}

/** Converte a order do MP para o formato interno já usado pela baixa da mensalidade. */
export function orderToPayment(order: MpOrder): MpPayment {
    const pay = order.transactions?.payments?.[0];
    const status = mapOrderStatus(pay?.status ?? order.status);
    const amount = Number(pay?.amount ?? order.total_amount ?? 0);
    return {
        id: order.id,
        status,
        status_detail: order.status_detail,
        transaction_amount: Number.isFinite(amount) ? amount : 0,
        external_reference: order.external_reference,
        date_approved: status === 'approved' ? (order.last_updated_date ?? null) : null,
        date_of_expiration: pay?.date_of_expiration ?? null,
        point_of_interaction: {
            transaction_data: {
                qr_code: pay?.payment_method?.qr_code,
                qr_code_base64: pay?.payment_method?.qr_code_base64,
                ticket_url: pay?.payment_method?.ticket_url,
            },
        },
    };
}

function mpErrorMessage(json: unknown, status: number): string {
    if (!json || typeof json !== 'object') return `Mercado Pago respondeu ${status}`;
    const body = json as { message?: string; error?: string; errors?: Array<{ message?: string; code?: string }> };
    if (body.message) return body.message;
    if (body.errors?.[0]?.message) return body.errors[0].message;
    if (body.errors?.[0]?.code) return body.errors[0].code;
    if (body.error) return body.error;
    return `Mercado Pago respondeu ${status}`;
}

export class MercadoPagoClient {
    constructor(
        private config: { accessToken: string; apiBase: string; notificationUrl: string | null },
        private fetchImpl: FetchLike = fetch as unknown as FetchLike
    ) {}

    private async request<T>(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
        const res = await this.fetchImpl(`${this.config.apiBase}${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${this.config.accessToken}`,
                'Content-Type': 'application/json',
                ...extraHeaders,
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const json = (await res.json().catch(() => null)) as T;
        if (!res.ok) {
            throw new MercadoPagoError(mpErrorMessage(json, res.status), res.status, json);
        }
        return json;
    }

    async createPix(input: CreatePixInput): Promise<MpPayment> {
        const payer: Record<string, unknown> = { email: input.payer.email };
        if (input.payer.firstName) payer.first_name = input.payer.firstName;
        if (input.payer.lastName) payer.last_name = input.payer.lastName;
        if (input.payer.cpf) payer.identification = { type: 'CPF', number: input.payer.cpf };
        const amount = amountString(input.amount);
        const order = await this.request<MpOrder>(
            'POST',
            '/v1/orders',
            {
                type: 'online',
                processing_mode: 'automatic',
                total_amount: amount,
                description: input.description.slice(0, 200),
                external_reference: input.externalReference,
                transactions: {
                    payments: [
                        {
                            amount,
                            expiration_time: expirationDuration(new Date(), input.expiresAt),
                            payment_method: { id: 'pix', type: 'bank_transfer' },
                        },
                    ],
                },
                payer,
            },
            { 'X-Idempotency-Key': input.idempotencyKey }
        );
        return orderToPayment(order);
    }

    async getPayment(id: string | number): Promise<MpPayment> {
        const order = await this.request<MpOrder>('GET', `/v1/orders/${encodeURIComponent(String(id))}`);
        return orderToPayment(order);
    }

    /** Orders da mesma referência nos últimos 29 dias. A busca exige begin_date e end_date. */
    async findOrdersByExternalReference(externalReference: string, now = new Date()): Promise<MpPayment[]> {
        const end = now;
        const begin = new Date(now.getTime() - 29 * 24 * 60 * 60_000);
        const qs = new URLSearchParams({
            begin_date: begin.toISOString(),
            end_date: end.toISOString(),
            external_reference: externalReference,
            type: 'online',
            page: '1',
            page_size: '20',
            sort_by: 'created_date',
            sort_order: 'desc',
        });
        const json = await this.request<{ data?: MpOrder[] }>('GET', `/v1/orders?${qs.toString()}`);
        return (json.data ?? []).map(orderToPayment);
    }

    async cancelPayment(id: string | number): Promise<MpPayment> {
        const order = await this.request<MpOrder>(
            'POST',
            `/v1/orders/${encodeURIComponent(String(id))}/cancel`,
            {},
            { 'X-Idempotency-Key': `gym-pix-cancel-${String(id)}-${Date.now()}` }
        );
        return orderToPayment(order);
    }
}

/**
 * Valida o header x-signature do webhook do Mercado Pago.
 * Manifesto: "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" assinado com HMAC-SHA256 (hex) usando a chave secreta.
 * Partes ausentes são omitidas; data.id alfanumérico vai em minúsculas.
 */
export function verifyMpSignature(params: {
    xSignature: string | undefined;
    xRequestId: string | undefined;
    dataId: string | undefined;
    secret: string;
}): boolean {
    const { xSignature, xRequestId, dataId, secret } = params;
    if (!xSignature || !secret) return false;
    let ts: string | undefined;
    let v1: string | undefined;
    for (const part of xSignature.split(',')) {
        const [k, ...rest] = part.split('=');
        const key = k?.trim();
        const value = rest.join('=').trim();
        if (key === 'ts') ts = value;
        else if (key === 'v1') v1 = value;
    }
    if (!ts || !v1) return false;
    let manifest = '';
    if (dataId) manifest += `id:${/^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId};`;
    if (xRequestId) manifest += `request-id:${xRequestId};`;
    manifest += `ts:${ts};`;
    const expected = createHmac('sha256', secret).update(manifest).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(v1.toLowerCase());
    return a.length === b.length && timingSafeEqual(a, b);
}

/** Orders API só aceita letras, números, hífen e underscore na referência externa. */
export const EXTERNAL_REF_PREFIX = 'gym_payment_';
const LEGACY_REF_PREFIX = 'gym-payment:';
export const externalReferenceFor = (paymentId: string) => `${EXTERNAL_REF_PREFIX}${paymentId}`;
export const paymentIdFromReference = (ref: string | null | undefined): string | null => {
    if (!ref) return null;
    if (ref.startsWith(EXTERNAL_REF_PREFIX)) return ref.slice(EXTERNAL_REF_PREFIX.length) || null;
    if (ref.startsWith(LEGACY_REF_PREFIX)) return ref.slice(LEGACY_REF_PREFIX.length) || null;
    return null;
};

export type SettlementDecision =
    | { kind: 'settle' }
    | { kind: 'already-paid' }
    | { kind: 'not-pending'; localStatus: string }
    | { kind: 'amount-mismatch'; expected: number; received: number }
    | { kind: 'ignore'; mpStatus: string };

/** Decide o que fazer com a mensalidade dado o pagamento consultado no MP (função pura, testável). */
export function decideSettlement(
    mp: Pick<MpPayment, 'status' | 'transaction_amount'>,
    local: { status: string; amount: number; pixAmount: number | null }
): SettlementDecision {
    if (mp.status !== 'approved') return { kind: 'ignore', mpStatus: mp.status };
    if (local.status === 'PAID') return { kind: 'already-paid' };
    if (local.status !== 'PENDING') return { kind: 'not-pending', localStatus: local.status };
    const expected = local.pixAmount ?? local.amount;
    if (Math.round(mp.transaction_amount * 100) < Math.round(expected * 100)) {
        return { kind: 'amount-mismatch', expected, received: mp.transaction_amount };
    }
    return { kind: 'settle' };
}
