import { randomBytes } from 'crypto';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { prismaClient } from '../../../config/prismaClient';
import { APP_TIMEZONE } from '../../../utils/dateUtils';
import { GymError } from '../GymError';
import { GymSettingsService } from '../GymSettingsService';
import { todayYmd, ymdToDbDate, addToYmd } from '../gymDates';
import { getStartOfDay, getEndOfDay } from '../../../utils/dateUtils';
import {
    isTelegramConfigured,
    sendTelegramMessage,
    telegramBotUsername,
} from './TelegramBotClient';

dayjs.extend(utc);
dayjs.extend(timezone);

const LINK_TTL_MS = 30 * 60 * 1000;

const EXPENSE_LABEL: Record<string, string> = {
    RENT: 'Aluguel',
    PAYROLL: 'Folha',
    UTILITIES: 'Contas (água/luz/etc.)',
    EQUIPMENT: 'Equipamentos',
    MAINTENANCE: 'Manutenção',
    SUPPLIES: 'Suprimentos',
    MARKETING: 'Marketing',
    TAXES: 'Impostos',
    OTHER: 'Outros',
};

export type TelegramAlertKind = 'pix_paid' | 'access_denied' | 'plan_expiring' | 'at_risk' | 'expense';

function brl(n: number) {
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function brDate(ymd: string | null | undefined) {
    if (!ymd) return '—';
    return ymd.split('-').reverse().join('/');
}

function makeLinkCode(): string {
    // 6 chars A-Z0-9, fácil de digitar
    return randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
}

class GymTelegramService {
    private settings = new GymSettingsService();

    status() {
        return {
            configured: isTelegramConfigured(),
            botUsername: telegramBotUsername(),
        };
    }

    /** Gera código e link t.me/bot?start=CODIGO para o admin vincular o chat. */
    async createLinkCode(organizationId: string) {
        if (!isTelegramConfigured()) {
            throw new GymError('Telegram ainda não está configurado no servidor (TELEGRAM_BOT_TOKEN)', 503);
        }
        const username = telegramBotUsername();
        if (!username) {
            throw new GymError('Defina TELEGRAM_BOT_USERNAME no servidor (sem @)', 503);
        }
        const code = makeLinkCode();
        const expiresAt = new Date(Date.now() + LINK_TTL_MS);
        await this.settings.get(organizationId);
        await prismaClient.gymSettings.update({
            where: { organizationId },
            data: { telegramLinkCode: code, telegramLinkCodeExpiresAt: expiresAt },
        });
        return {
            code,
            expiresAt: expiresAt.toISOString(),
            botUsername: username,
            deepLink: `https://t.me/${username}?start=${code}`,
            instructions: [
                `Abra o bot @${username} no Telegram (ou toque no link).`,
                'Toque em Iniciar / Start (ou envie o código se já tiver conversa aberta).',
                'Pronto — os alertas passam a chegar neste chat.',
            ],
        };
    }

    async unlink(organizationId: string) {
        await this.settings.get(organizationId);
        await prismaClient.gymSettings.update({
            where: { organizationId },
            data: {
                telegramChatId: null,
                telegramLinkCode: null,
                telegramLinkCodeExpiresAt: null,
            },
        });
        return { unlinked: true };
    }

    /**
     * Webhook do Telegram: /start CODIGO vincula o chat à academia.
     * Body = Update da Bot API.
     */
    async handleWebhookUpdate(update: {
        message?: { text?: string; chat?: { id?: number }; from?: { first_name?: string } };
    }) {
        const text = update.message?.text?.trim() ?? '';
        const chatId = update.message?.chat?.id;
        if (chatId == null || !text) return { handled: false };

        const startMatch = text.match(/^\/start(?:@\w+)?(?:\s+(.+))?$/i);
        if (!startMatch) {
            if (/^\/start/i.test(text) || /^oi|^olá|^ola/i.test(text)) {
                await sendTelegramMessage(
                    String(chatId),
                    'Para vincular sua academia, abra Configurações no painel e use o link “Conectar Telegram”.'
                );
            }
            return { handled: true, linked: false };
        }

        const code = (startMatch[1] ?? '').trim().toUpperCase();
        if (!code) {
            await sendTelegramMessage(
                String(chatId),
                'Para vincular, use o link gerado em Configurações → Telegram no painel da academia.'
            );
            return { handled: true, linked: false };
        }

        const settings = await prismaClient.gymSettings.findFirst({
            where: {
                telegramLinkCode: code,
                telegramLinkCodeExpiresAt: { gt: new Date() },
            },
            select: { organizationId: true, organization: { select: { name: true } } },
        });

        if (!settings) {
            await sendTelegramMessage(
                String(chatId),
                'Código inválido ou expirado. Gere um novo link em Configurações → Telegram.'
            );
            return { handled: true, linked: false };
        }

        await prismaClient.gymSettings.update({
            where: { organizationId: settings.organizationId },
            data: {
                telegramChatId: String(chatId),
                telegramLinkCode: null,
                telegramLinkCodeExpiresAt: null,
            },
        });

        const name = settings.organization.name;
        const who = update.message?.from?.first_name ? `, ${update.message.from.first_name}` : '';
        await sendTelegramMessage(
            String(chatId),
            `Pronto${who}! Este chat está vinculado à academia “${name}”.\nVocê receberá os alertas que marcar nas configurações.`
        );
        return { handled: true, linked: true, organizationId: settings.organizationId };
    }

    /** Envia se o canal estiver ligado e o tipo de alerta estiver ativo. */
    async notify(organizationId: string, kind: TelegramAlertKind, text: string): Promise<boolean> {
        if (!isTelegramConfigured()) return false;
        const s = await this.settings.get(organizationId);
        if (!s.telegramChatId) return false;

        const enabled =
            (kind === 'pix_paid' && s.telegramAlertPixPaid) ||
            (kind === 'access_denied' && s.telegramAlertAccessDenied) ||
            (kind === 'plan_expiring' && s.telegramAlertPlanExpiring) ||
            (kind === 'at_risk' && s.telegramAlertAtRisk) ||
            (kind === 'expense' && s.telegramAlertExpense);

        if (!enabled) return false;

        const result = await sendTelegramMessage(s.telegramChatId, text);
        if (!result.ok) {
            console.error(`[telegram] Falha ao enviar (${organizationId}/${kind}):`, result.description);
            return false;
        }
        return true;
    }

    /** Após createMany de avisos: manda Telegram só para os que acabaram de ser criados. */
    async notifyFreshNotifications(
        organizationId: string,
        items: Array<{ type: string; title: string; message: string; dedupeKey: string }>,
        batchStartedAt: Date
    ) {
        if (!isTelegramConfigured() || items.length === 0) return;
        const keys = items.map((i) => i.dedupeKey);
        const fresh = await prismaClient.notification.findMany({
            where: {
                organizationId,
                dedupeKey: { in: keys },
                createdAt: { gte: batchStartedAt },
            },
            select: { type: true, title: true, message: true },
        });
        for (const n of fresh) {
            if (n.type === 'MEMBER_AT_RISK') {
                await this.notify(organizationId, 'at_risk', `Aluno em risco\n${n.title}\n${n.message}`);
            } else if (n.type === 'PLAN_EXPIRING') {
                await this.notify(organizationId, 'plan_expiring', `Plano vencendo\n${n.title}\n${n.message}`);
            }
        }
    }

    /**
     * Resumo diário + despesas do dia (recorrentes com dayOfMonth = hoje).
     * @param ignoreHour se true, envia para qualquer academia que ainda não recebeu hoje (cron diário na Vercel).
     */
    async dispatchDueDigests(options: { ignoreHour?: boolean } = {}) {
        if (!isTelegramConfigured()) return { sent: 0, skipped: 0 };
        const now = dayjs().tz(APP_TIMEZONE);
        const hour = now.hour();
        const today = todayYmd();
        const dayOfMonth = Math.min(now.date(), 28);

        const candidates = await prismaClient.gymSettings.findMany({
            where: {
                telegramChatId: { not: null },
                organization: { businessType: 'GYM', disabledAt: null },
                ...(options.ignoreHour ? {} : { telegramDigestHour: hour }),
            },
            select: {
                organizationId: true,
                telegramChatId: true,
                telegramDigestEnabled: true,
                telegramAlertExpense: true,
                telegramLastDigestOn: true,
                organization: { select: { name: true } },
            },
        });

        let sent = 0;
        let skipped = 0;
        for (const row of candidates) {
            if (row.telegramLastDigestOn === today) continue;
            if (!row.telegramDigestEnabled && !row.telegramAlertExpense) continue;
            try {
                if (row.telegramDigestEnabled) {
                    const text = await this.buildDigestText(row.organizationId, row.organization.name, {
                        includeExpense: row.telegramAlertExpense,
                        dayOfMonth,
                        today,
                    });
                    const result = await sendTelegramMessage(row.telegramChatId!, text);
                    if (!result.ok) {
                        console.error(`[telegram] Digest falhou (${row.organizationId}):`, result.description);
                        skipped++;
                        continue;
                    }
                } else {
                    const expenses = await prismaClient.gymRecurringExpense.findMany({
                        where: { organizationId: row.organizationId, active: true, dayOfMonth },
                        select: { description: true, amount: true, category: true },
                        take: 20,
                    });
                    if (expenses.length === 0) {
                        await prismaClient.gymSettings.update({
                            where: { organizationId: row.organizationId },
                            data: { telegramLastDigestOn: today },
                        });
                        continue;
                    }
                    const lines = [`Despesas previstas hoje — ${row.organization.name}`, brDate(today), ''];
                    for (const e of expenses) {
                        const cat = EXPENSE_LABEL[e.category] ?? e.category;
                        lines.push(`· ${e.description} — ${brl(Number(e.amount.toString()))} (${cat})`);
                    }
                    const result = await sendTelegramMessage(row.telegramChatId!, lines.join('\n'));
                    if (!result.ok) {
                        skipped++;
                        continue;
                    }
                }
                await prismaClient.gymSettings.update({
                    where: { organizationId: row.organizationId },
                    data: { telegramLastDigestOn: today },
                });
                sent++;
            } catch (e) {
                console.error(`[telegram] Digest erro (${row.organizationId}):`, e);
                skipped++;
            }
        }
        return { sent, skipped };
    }

    private async buildDigestText(
        organizationId: string,
        orgName: string,
        opts: { includeExpense: boolean; dayOfMonth: number; today: string }
    ) {
        // O resumo sai de manhã: o movimento é o do dia anterior, completo.
        const reportDay = addToYmd(opts.today, 0, -1);
        const dayStart = getStartOfDay(reportDay);
        const dayEnd = getEndOfDay(reportDay);
        const todayDb = ymdToDbDate(opts.today);
        const planLimitDb = ymdToDbDate(addToYmd(opts.today, 0, 5));

        const [paidAgg, checkIns, denied, atRisk, planExpiring, overdueCount, expensesToday] = await Promise.all([
            prismaClient.payment.aggregate({
                where: {
                    organizationId,
                    status: 'PAID',
                    paidAt: { gte: dayStart, lte: dayEnd },
                },
                _sum: { amount: true },
                _count: true,
            }),
            prismaClient.accessEvent.count({
                where: {
                    organizationId,
                    result: 'GRANTED',
                    direction: 'IN',
                    occurredAt: { gte: dayStart, lte: dayEnd },
                },
            }),
            prismaClient.accessEvent.count({
                where: {
                    organizationId,
                    result: 'DENIED',
                    method: { not: 'MANUAL' },
                    occurredAt: { gte: dayStart, lte: dayEnd },
                },
            }),
            prismaClient.member.count({ where: { organizationId, memberStatus: 'AT_RISK' } }),
            prismaClient.member.count({
                where: {
                    organizationId,
                    memberStatus: { not: 'INACTIVE' },
                    planExpiresAt: { gte: todayDb, lte: planLimitDb },
                },
            }),
            prismaClient.payment.count({
                where: {
                    organizationId,
                    status: 'PENDING',
                    dueDate: { lt: todayDb },
                },
            }),
            opts.includeExpense
                ? prismaClient.gymRecurringExpense.findMany({
                      where: { organizationId, active: true, dayOfMonth: opts.dayOfMonth },
                      select: { description: true, amount: true, category: true },
                      take: 20,
                  })
                : Promise.resolve([]),
        ]);

        const paidCount = paidAgg._count;
        const paidSum = Number(paidAgg._sum.amount?.toString() ?? 0);

        const lines = [
            `Resumo de ontem — ${orgName}`,
            brDate(reportDay),
            '',
            `Pagamentos: ${paidCount} (${brl(paidSum)})`,
            `Check-ins: ${checkIns}`,
            `Acessos negados: ${denied}`,
            '',
            'Situação hoje:',
            `Alunos em risco: ${atRisk}`,
            `Planos vencendo: ${planExpiring}`,
            `Mensalidades em atraso: ${overdueCount}`,
        ];

        if (expensesToday.length > 0) {
            lines.push('', 'Despesas previstas hoje:');
            for (const e of expensesToday) {
                const cat = EXPENSE_LABEL[e.category] ?? e.category;
                lines.push(`· ${e.description} — ${brl(Number(e.amount.toString()))} (${cat})`);
            }
        }

        lines.push('', 'Abra o painel para detalhes.');
        return lines.join('\n');
    }
}

export { GymTelegramService, brl, brDate };
