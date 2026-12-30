import { prismaClient } from '../../../config/prismaClient';
import { GymError } from '../GymError';
import { GymNotificationService } from '../GymNotificationService';
import { dbDateToYmd } from '../gymDates';
import {
    MercadoPagoClient,
    MercadoPagoError,
    decideSettlement,
    externalReferenceFor,
    paymentIdFromReference,
    pickOrderForCharge,
    pixIdempotencyKey,
    readMpConfig,
    verifyMpSignature,
    type FetchLike,
    type MpConfig,
    type MpPayment,
} from './mercadoPago';
import { MercadoPagoAccountService, type MpCredentials } from './MercadoPagoAccountService';
import { CheckThrottle, RECONCILE_GRACE_MS, runInBatches } from './pixReconcile';

const memberCheckThrottle = new CheckThrottle(60_000);

/** De onde vem o token do MP: conta da academia (OAuth) ou global (teste). Injetável nos testes. */
export interface MpCredentialProvider {
    credentialsFor(organizationId: string): Promise<MpCredentials | null>;
    credentialsForMpUser(mpUserId: string): Promise<MpCredentials[]>;
    globalCredentials(): MpCredentials | null;
}

/** Reaproveita a cobrança se ainda faltar pelo menos isso para expirar. */
const REUSE_MIN_REMAINING_MS = 10 * 60 * 1000;

const money = (v: { toString(): string } | null | undefined) => (v === null || v === undefined ? null : Number(v.toString()));
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brDate = (ymd: string | null) => (ymd ? ymd.split('-').reverse().join('/') : '');
const isEmail = (s: string | null | undefined): s is string => !!s && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

type PaymentWithMember = NonNullable<Awaited<ReturnType<GymPixService['loadPayment']>>>;

export function pixToJson(p: {
    id: string;
    status: string;
    amount: { toString(): string };
    dueDate: Date;
    externalPaymentId: string | null;
    pixStatus: string | null;
    pixAmount: { toString(): string } | null;
    pixQrCode: string | null;
    pixQrCodeBase64: string | null;
    pixTicketUrl: string | null;
    pixExpiresAt: Date | null;
    paidAt: Date | null;
}) {
    return {
        paymentId: p.id,
        paymentStatus: p.status,
        amount: money(p.pixAmount) ?? money(p.amount),
        dueDate: dbDateToYmd(p.dueDate),
        paidAt: p.paidAt,
        pix: p.externalPaymentId
            ? {
                  id: p.externalPaymentId,
                  status: p.pixStatus,
                  qrCode: p.pixQrCode,
                  qrCodeBase64: p.pixQrCodeBase64,
                  ticketUrl: p.pixTicketUrl,
                  expiresAt: p.pixExpiresAt,
              }
            : null,
    };
}

/**
 * Cobrança Pix das mensalidades via Mercado Pago (API de Orders).
 * Configuração global por env (MERCADOPAGO_ACCESS_TOKEN / MERCADOPAGO_WEBHOOK_SECRET); sem token, fica desligada.
 */
export class GymPixService {
    private notifications = new GymNotificationService();

    constructor(
        private config: MpConfig = readMpConfig(),
        private fetchImpl?: FetchLike,
        private credentials: MpCredentialProvider = new MercadoPagoAccountService(undefined, undefined, fetchImpl)
    ) {}

    /** Pix disponível para esta academia (conta MP conectada, ou token global de teste). */
    async isEnabledFor(organizationId: string) {
        return !!(await this.credentials.credentialsFor(organizationId));
    }

    private clientWith(creds: MpCredentials, timeoutMs?: number) {
        const timed: FetchLike | undefined = timeoutMs
            ? (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
            : undefined;
        return new MercadoPagoClient(
            { accessToken: creds.accessToken, apiBase: this.config.apiBase, notificationUrl: this.config.notificationUrl },
            this.fetchImpl ?? timed
        );
    }

    private async clientFor(organizationId: string) {
        const creds = await this.credentials.credentialsFor(organizationId);
        if (!creds) {
            throw new GymError(
                'Conecte a conta Mercado Pago da academia em Regras automáticas › Recebimento por Pix para cobrar via Pix.',
                503,
                'PIX_DISABLED'
            );
        }
        return { client: this.clientWith(creds), creds };
    }

    private loadPayment(where: { id: string; organizationId?: string }) {
        return prismaClient.payment.findFirst({
            where,
            include: {
                member: { select: { id: true, name: true, email: true, cpf: true } },
                organization: { select: { name: true } },
            },
        });
    }

    /** Gera (ou reaproveita) a cobrança Pix de uma mensalidade pendente. */
    async charge(organizationId: string, paymentId: string) {
        const { client, creds } = await this.clientFor(organizationId);
        const p = await this.loadPayment({ id: paymentId, organizationId });
        if (!p) throw new GymError('Mensalidade não encontrada', 404);
        if (p.status !== 'PENDING') throw new GymError('Esta mensalidade não está pendente', 400);
        const amount = money(p.amount) ?? 0;
        if (amount <= 0) throw new GymError('Mensalidade sem valor: ajuste o valor antes de cobrar', 400);

        const now = Date.now();
        const reusable =
            p.externalPaymentId &&
            p.pixStatus === 'pending' &&
            p.pixQrCode &&
            p.pixExpiresAt &&
            p.pixExpiresAt.getTime() - now > REUSE_MIN_REMAINING_MS &&
            money(p.pixAmount) === amount;
        if (reusable) return { reused: true, ...pixToJson(p) };

        // Cobrança anterior vencida/valor diferente: tenta cancelar no MP (se falhar, o webhook ainda dá baixa se for paga)
        if (p.externalPaymentId && p.pixStatus === 'pending') {
            await client.cancelPayment(p.externalPaymentId).catch(() => undefined);
        }

        // Se a cobrança anterior não ficou gravada aqui, a order ainda existe no MP.
        // Buscar evita criar outra e também recupera a chave de idempotência já usada.
        let previousOrderId = p.externalPaymentId;
        const recovered = await this.recoverExistingOrder(client, p.id);
        if (recovered.kind === 'approved' && recovered.order) {
            return this.settleCharge(p, recovered.order, creds, amount);
        }
        if (recovered.kind === 'pending' && recovered.order) {
            const full = await client.getPayment(recovered.order.id).catch(() => recovered.order!);
            if (full.status === 'approved') return this.settleCharge(p, full, creds, amount);
            if (full.point_of_interaction?.transaction_data?.qr_code) {
                return this.savePendingCharge(p, full, amount, now);
            }
        }
        previousOrderId = previousOrderId ?? recovered.previousId ?? null;

        const [firstName, ...rest] = p.member.name.trim().split(/\s+/);
        const cpf = p.member.cpf && /^\d{11}$/.test(p.member.cpf) ? p.member.cpf : null;
        const email = isEmail(p.member.email)
            ? p.member.email
            : (this.config.defaultPayerEmail ?? `aluno-${p.member.id.slice(0, 8)}@gestaocgs.com`);
        let mp: MpPayment;
        try {
            mp = await client.createPix({
                amount,
                description: `Mensalidade ${p.organization.name} - venc. ${brDate(dbDateToYmd(p.dueDate))}`,
                externalReference: externalReferenceFor(p.id),
                // Mesma chave = mesma cobrança no MP (clique duplo não gera dois Pix)
                idempotencyKey: pixIdempotencyKey(p.id, amount, previousOrderId),
                expiresAt: new Date(now + this.config.expirationMinutes * 60_000),
                payer: { email, firstName, lastName: rest.join(' ') || undefined, cpf },
            });
        } catch (error) {
            if (error instanceof MercadoPagoError && error.status === 409) {
                const again = await this.recoverExistingOrder(client, p.id);
                if (again.kind === 'approved' && again.order) return this.settleCharge(p, again.order, creds, amount);
                if (again.kind === 'pending' && again.order) {
                    const full = await client.getPayment(again.order.id).catch(() => again.order!);
                    if (full.status === 'approved') return this.settleCharge(p, full, creds, amount);
                    if (full.point_of_interaction?.transaction_data?.qr_code) return this.savePendingCharge(p, full, amount, now);
                }
            }
            if (error instanceof MercadoPagoError) {
                console.error('[pix] Erro ao criar cobrança no Mercado Pago:', error.status, JSON.stringify(error.body));
                throw new GymError(
                    error.status === 401 || error.status === 403
                        ? 'O Mercado Pago recusou o acesso desta academia. Conecte a conta Mercado Pago de novo.'
                        : `Não foi possível gerar o Pix no Mercado Pago: ${error.message}`,
                    502,
                    'PIX_PROVIDER_ERROR'
                );
            }
            throw error;
        }

        // No ambiente de teste, first_name APRO aprova o Pix na hora. A order paga deixa de trazer o QR.
        if (mp.status !== 'approved' && !mp.point_of_interaction?.transaction_data?.qr_code && mp.id) {
            mp = await client.getPayment(mp.id);
        }
        if (mp.status === 'approved') return this.settleCharge(p, mp, creds, amount);

        const td = mp.point_of_interaction?.transaction_data ?? {};
        if (!td.qr_code) throw new GymError('O Mercado Pago não devolveu o código Pix. Tente de novo.', 502, 'PIX_PROVIDER_ERROR');
        return this.savePendingCharge(p, mp, amount, now);
    }

    /** Procura orders desta mensalidade quando o id local se perdeu ou a chave de idempotência já foi usada. */
    private async recoverExistingOrder(client: MercadoPagoClient, paymentId: string) {
        try {
            const orders = await client.findOrdersByExternalReference(externalReferenceFor(paymentId));
            return pickOrderForCharge(orders);
        } catch (error) {
            console.error('[pix] Falha ao buscar cobrança existente no Mercado Pago:', error instanceof Error ? error.message : error);
            return { kind: 'none' as const };
        }
    }

    /** Pix de teste com nome APRO pode voltar já pago, sem QR. A mensalidade precisa ser baixada mesmo assim. */
    private async settleCharge(p: PaymentWithMember, mp: MpPayment, creds: MpCredentials, amount: number) {
        await prismaClient.payment.update({
            where: { id: p.id },
            data: {
                externalPaymentId: String(mp.id),
                pixStatus: 'approved',
                pixAmount: amount,
            },
        });
        await this.applyMpPayment(mp, creds);
        const settled = await this.loadPayment({ id: p.id, organizationId: p.organizationId });
        return { reused: false, ...pixToJson(settled ?? p) };
    }

    private async savePendingCharge(p: PaymentWithMember, mp: MpPayment, amount: number, now: number) {
        const td = mp.point_of_interaction?.transaction_data ?? {};
        const updated = await prismaClient.payment.update({
            where: { id: p.id },
            data: {
                externalPaymentId: String(mp.id),
                pixStatus: mp.status,
                pixAmount: amount,
                pixQrCode: td.qr_code ?? null,
                pixQrCodeBase64: td.qr_code_base64 ?? null,
                pixTicketUrl: td.ticket_url ?? null,
                pixExpiresAt: mp.date_of_expiration ? new Date(mp.date_of_expiration) : new Date(now + this.config.expirationMinutes * 60_000),
            },
        });
        return { reused: false, ...pixToJson(updated) };
    }

    /** Situação da cobrança. Se ainda pendente, confere no MP (cobre webhook atrasado/perdido). */
    async status(organizationId: string, paymentId: string) {
        let p = await this.loadPayment({ id: paymentId, organizationId });
        if (!p) throw new GymError('Mensalidade não encontrada', 404);
        const creds = await this.credentials.credentialsFor(organizationId);
        if (creds && p.status === 'PENDING' && p.externalPaymentId && p.pixStatus === 'pending') {
            try {
                const mp = await this.clientWith(creds).getPayment(p.externalPaymentId);
                await this.applyMpPayment(mp, creds);
                p = (await this.loadPayment({ id: paymentId, organizationId }))!;
            } catch (error) {
                console.error('[pix] Falha ao consultar pagamento no Mercado Pago:', error instanceof Error ? error.message : error);
            }
        }
        return { enabled: !!creds, ...pixToJson(p) };
    }

    /**
     * Confere no MP os Pix ainda pendentes e dá baixa nos que foram pagos sem o webhook chegar.
     * Sem filtro, roda para todas as academias (rotina diária). Nunca lança erro.
     */
    async reconcilePending(scope?: { organizationId: string; memberId?: string }) {
        const summary = { checked: 0, settled: 0, failed: 0 };
        const timeoutMs = scope ? 3000 : 5000;
        const deadline = Date.now() + (scope ? 3000 : 20000);
        try {
            if (scope && !memberCheckThrottle.allow(`${scope.organizationId}:${scope.memberId}`)) return summary;

            const pending = await prismaClient.payment.findMany({
                where: {
                    ...scope,
                    status: 'PENDING',
                    pixStatus: 'pending',
                    externalPaymentId: { not: null },
                    pixExpiresAt: { gte: new Date(Date.now() - RECONCILE_GRACE_MS) },
                },
                select: { organizationId: true, externalPaymentId: true },
                // Os que vencem primeiro saem antes da janela de conferência.
                orderBy: { pixExpiresAt: 'asc' },
                take: !scope ? 300 : scope.memberId ? 5 : 20,
            });

            const credsByOrg = new Map<string, Promise<MpCredentials | null>>();
            await runInBatches(pending, { size: 5, deadline }, async (p) => {
                try {
                    let credsPromise = credsByOrg.get(p.organizationId);
                    if (!credsPromise) {
                        credsPromise = this.credentials.credentialsFor(p.organizationId);
                        credsByOrg.set(p.organizationId, credsPromise);
                    }
                    const creds = await credsPromise;
                    if (!creds || !p.externalPaymentId) return;
                    const mp = await this.clientWith(creds, timeoutMs).getPayment(p.externalPaymentId);
                    const result = await this.applyMpPayment(mp, creds);
                    summary.checked++;
                    if (result === 'settled') summary.settled++;
                } catch (error) {
                    summary.failed++;
                    console.error('[pix] Falha ao conferir Pix pendente:', error instanceof Error ? error.message : error);
                }
            });
        } catch (error) {
            summary.failed++;
            console.error('[pix] Falha na conferência de Pix pendentes:', error instanceof Error ? error.message : error);
        }
        return summary;
    }

    /**
     * Webhook do Mercado Pago. Valida x-signature, consulta o pagamento na API (nunca confia no corpo)
     * e dá baixa na mensalidade. Idempotente.
     */
    async handleWebhook(input: {
        dataId: string | undefined;
        type: string | undefined;
        mpUserId?: string | undefined;
        xSignature: string | undefined;
        xRequestId: string | undefined;
    }): Promise<{ status: number; body: Record<string, unknown> }> {
        if (!this.config.webhookSecret) {
            return { status: 503, body: { error: 'MERCADOPAGO_WEBHOOK_SECRET não configurado' } };
        }
        if (!verifyMpSignature({ ...input, secret: this.config.webhookSecret })) {
            return { status: 401, body: { error: 'Assinatura inválida' } };
        }
        // Orders API notifica o tópico order/orders. payment fica ignorado (integração nova não usa Payments).
        if (input.type && input.type !== 'order' && input.type !== 'orders') {
            return { status: 200, body: { ignored: `tipo ${input.type}` } };
        }
        if (!input.dataId) return { status: 200, body: { ignored: 'sem data.id' } };

        // Descobre de qual academia é: 1) mensalidade com esse id do MP; 2) contas com o user_id da notificação; 3) token global (teste)
        const candidates: MpCredentials[] = [];
        const local = await prismaClient.payment.findFirst({
            where: { externalPaymentId: input.dataId },
            select: { organizationId: true },
        });
        if (local) {
            const c = await this.credentials.credentialsFor(local.organizationId);
            if (c) candidates.push(c);
        }
        if (input.mpUserId) candidates.push(...(await this.credentials.credentialsForMpUser(input.mpUserId)));
        const g = this.credentials.globalCredentials();
        if (g) candidates.push(g);
        const seen = new Set<string>();
        const unique = candidates.filter((c) => (seen.has(c.accessToken) ? false : (seen.add(c.accessToken), true)));
        if (unique.length === 0) return { status: 200, body: { ignored: 'nenhuma conta conectada para esta notificação' } };

        for (const creds of unique) {
            let mp: MpPayment;
            try {
                mp = await this.clientWith(creds).getPayment(input.dataId);
            } catch (error) {
                // 404/401/403 = o pagamento não é desta conta: tenta a próxima
                if (error instanceof MercadoPagoError && [401, 403, 404].includes(error.status)) continue;
                throw error;
            }
            const result = await this.applyMpPayment(mp, creds);
            return { status: 200, body: { ok: true, result } };
        }
        // Ex.: simulação do painel (id inexistente). 200 para o MP não reenviar.
        return { status: 200, body: { ignored: 'pagamento não encontrado no Mercado Pago' } };
    }

    /** Aplica o estado do pagamento do MP na mensalidade correspondente (por external_reference). */
    async applyMpPayment(mp: MpPayment, creds?: MpCredentials): Promise<string> {
        const localId = paymentIdFromReference(mp.external_reference);
        if (!localId) return 'ignored:not-ours';
        const p = await this.loadPayment({ id: localId });
        if (!p) return 'ignored:payment-not-found';
        // Pagamento lido com o token de uma academia só pode baixar mensalidade dessa academia
        if (creds?.source === 'oauth' && creds.organizationId !== p.organizationId) return 'ignored:other-organization';
        const mpId = String(mp.id);
        const isCurrent = p.externalPaymentId === mpId;

        const decision = decideSettlement(mp, {
            status: p.status,
            amount: money(p.amount) ?? 0,
            pixAmount: isCurrent ? money(p.pixAmount) : null,
        });

        if (decision.kind === 'settle') {
            const res = await prismaClient.payment.updateMany({
                where: { id: p.id, status: 'PENDING' },
                data: {
                    status: 'PAID',
                    paidAt: mp.date_approved ? new Date(mp.date_approved) : new Date(),
                    method: 'PIX',
                    receivedById: null,
                    externalPaymentId: mpId,
                    pixStatus: 'approved',
                },
            });
            if (res.count === 1) {
                const msg = `${p.member.name} pagou ${brl(mp.transaction_amount)} da mensalidade com vencimento em ${brDate(dbDateToYmd(p.dueDate))}.`;
                await this.notify(p, 'PAYMENT_RECEIVED', `PIX_PAID:${mpId}`, 'Pix recebido', msg);
                void import('../telegram/GymTelegramService')
                    .then(({ GymTelegramService }) =>
                        new GymTelegramService().notify(
                            p.organizationId,
                            'pix_paid',
                            `Pix recebido\n${p.member.name} · ${brl(mp.transaction_amount)}`
                        )
                    )
                    .catch((e) => console.error('[telegram] pix_paid:', e));
                return 'settled';
            }
            return 'already-settled';
        }

        if (isCurrent && p.pixStatus !== mp.status) {
            await prismaClient.payment.update({ where: { id: p.id }, data: { pixStatus: mp.status } });
        }

        if (decision.kind === 'already-paid') {
            if (isCurrent) return 'already-settled';
            await this.notify(p, 'PAYMENT_ISSUE', `PIX_DUP:${mpId}`, 'Pix recebido em mensalidade já paga',
                `${p.member.name} pagou ${brl(mp.transaction_amount)} via Pix numa mensalidade que já estava paga. Confira se precisa devolver no Mercado Pago.`);
            return 'duplicate';
        }
        if (decision.kind === 'not-pending') {
            await this.notify(p, 'PAYMENT_ISSUE', `PIX_CANCELLED:${mpId}`, 'Pix recebido em mensalidade cancelada',
                `${p.member.name} pagou ${brl(mp.transaction_amount)} via Pix numa mensalidade cancelada. Confira no Mercado Pago.`);
            return 'not-pending';
        }
        if (decision.kind === 'amount-mismatch') {
            await this.notify(p, 'PAYMENT_ISSUE', `PIX_AMOUNT:${mpId}`, 'Pix com valor diferente',
                `${p.member.name} pagou ${brl(decision.received)} via Pix, mas a mensalidade é ${brl(decision.expected)}. A baixa não foi feita.`);
            return 'amount-mismatch';
        }
        return `ignored:${decision.mpStatus}`;
    }

    /** Ao dar baixa manual ou cancelar a mensalidade, cancela o Pix em aberto no MP (sem travar se falhar). */
    async cancelActivePixQuietly(paymentId: string) {
        const p = await prismaClient.payment.findUnique({
            where: { id: paymentId },
            select: { externalPaymentId: true, pixStatus: true, organizationId: true },
        });
        if (!p?.externalPaymentId || p.pixStatus !== 'pending') return;
        try {
            const creds = await this.credentials.credentialsFor(p.organizationId);
            if (!creds) return;
            await this.clientWith(creds).cancelPayment(p.externalPaymentId);
            await prismaClient.payment.update({ where: { id: paymentId }, data: { pixStatus: 'cancelled' } });
        } catch (error) {
            console.error('[pix] Não foi possível cancelar o Pix no Mercado Pago:', error instanceof Error ? error.message : error);
        }
    }

    private notify(p: PaymentWithMember, type: 'PAYMENT_RECEIVED' | 'PAYMENT_ISSUE', dedupeKey: string, title: string, message: string) {
        return this.notifications.createMany(p.organizationId, [{ type, dedupeKey, title, message, memberId: p.memberId }]);
    }
}
