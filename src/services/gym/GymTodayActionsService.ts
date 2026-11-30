import { prismaClient } from '../../config/prismaClient';
import { diffCalendarDaysInAppTimezone, getStartOfDay, getEndOfDay, parseLocalDate } from '../../utils/dateUtils';
import { GymSettingsService } from './GymSettingsService';
import { memberPublicSelect, withComputed } from './GymMembersService';
import { addToYmd, dbDateToYmd, todayYmd, ymdToDbDate } from './gymDates';
import { GymPixService } from './pix/GymPixService';
import { GymError } from './GymError';

export type TodayActionKind =
    | 'PAYMENT_OVERDUE'
    | 'PLAN_EXPIRED'
    | 'PLAN_EXPIRING'
    | 'AT_RISK'
    | 'ACCESS_DENIED';

const URGENCY: Record<TodayActionKind, number> = {
    PAYMENT_OVERDUE: 50,
    PLAN_EXPIRED: 40,
    ACCESS_DENIED: 35,
    PLAN_EXPIRING: 25,
    AT_RISK: 20,
};

const ACTION_LIMIT = 80;

export type TodayActionMember = ReturnType<typeof withComputed>;

export type TodayActionItem = {
    id: string;
    kind: TodayActionKind;
    urgency: number;
    title: string;
    detail: string;
    memberId: string | null;
    member: TodayActionMember | null;
    paymentId: string | null;
    accessEventId: string | null;
    occurredAt: string | null;
};

class GymTodayActionsService {
    async execute(organizationId: string) {
        const settings = await new GymSettingsService().get(organizationId);
        const today = todayYmd();
        const todayDb = ymdToDbDate(today);
        const planLimit = ymdToDbDate(addToYmd(today, 0, settings.planExpiringNoticeDays));
        const todayStart = getStartOfDay(new Date());
        const todayEnd = getEndOfDay(new Date());
        const now = new Date();

        const [overduePayments, planExpired, planExpiring, atRisk, deniedToday, paidToday, checkInsToday, pixEnabled] =
            await Promise.all([
                prismaClient.payment.findMany({
                    where: { organizationId, status: 'PENDING', dueDate: { lt: todayDb } },
                    select: {
                        id: true,
                        amount: true,
                        dueDate: true,
                        memberId: true,
                        member: { select: memberPublicSelect },
                    },
                    orderBy: { dueDate: 'asc' },
                    take: 200,
                }),
                prismaClient.member.findMany({
                    where: { organizationId, memberStatus: { not: 'INACTIVE' }, planExpiresAt: { lt: todayDb } },
                    select: memberPublicSelect,
                    orderBy: { planExpiresAt: 'asc' },
                    take: 50,
                }),
                prismaClient.member.findMany({
                    where: {
                        organizationId,
                        memberStatus: { not: 'INACTIVE' },
                        planExpiresAt: { gte: todayDb, lte: planLimit },
                    },
                    select: memberPublicSelect,
                    orderBy: { planExpiresAt: 'asc' },
                    take: 50,
                }),
                prismaClient.member.findMany({
                    where: { organizationId, memberStatus: 'AT_RISK' },
                    select: memberPublicSelect,
                    orderBy: [{ lastCheckInAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
                    take: 50,
                }),
                prismaClient.accessEvent.findMany({
                    where: {
                        organizationId,
                        result: 'DENIED',
                        method: { not: 'MANUAL' },
                        occurredAt: { gte: todayStart, lte: todayEnd },
                    },
                    orderBy: { occurredAt: 'desc' },
                    take: 40,
                    include: {
                        member: { select: memberPublicSelect },
                    },
                }),
                prismaClient.payment.aggregate({
                    where: {
                        organizationId,
                        status: 'PAID',
                        paidAt: { gte: todayStart, lte: todayEnd },
                    },
                    _sum: { amount: true },
                    _count: true,
                }),
                prismaClient.accessEvent.count({
                    where: {
                        organizationId,
                        result: 'GRANTED',
                        direction: 'IN',
                        occurredAt: { gte: todayStart, lte: todayEnd },
                    },
                }),
                new GymPixService().isEnabledFor(organizationId),
            ]);

        const items: TodayActionItem[] = [];
        const seenPaymentMember = new Set<string>();

        for (const p of overduePayments) {
            if (seenPaymentMember.has(p.memberId)) continue;
            seenPaymentMember.add(p.memberId);
            const member = withComputed(p.member, now);
            const dueYmd = dbDateToYmd(p.dueDate)!;
            const daysLate = diffCalendarDaysInAppTimezone(parseLocalDate(dueYmd), new Date());
            items.push({
                id: `pay-${p.id}`,
                kind: 'PAYMENT_OVERDUE',
                urgency: URGENCY.PAYMENT_OVERDUE + Math.min(daysLate, 30),
                title: 'Mensalidade atrasada',
                detail: `Venceu há ${daysLate} dia(s) · ${dueYmd.split('-').reverse().join('/')}`,
                memberId: p.memberId,
                member,
                paymentId: p.id,
                accessEventId: null,
                occurredAt: null,
            });
        }

        const seenPlan = new Set<string>();
        for (const m of planExpired) {
            seenPlan.add(m.id);
            const member = withComputed(m, now);
            const exp = member.daysToPlanExpiry;
            const detail =
                exp !== null && exp < 0
                    ? `Venceu há ${Math.abs(exp)} dia(s)`
                    : member.planExpiresAt
                      ? `Venceu em ${member.planExpiresAt}`
                      : 'Plano vencido';
            items.push({
                id: `plan-exp-${m.id}`,
                kind: 'PLAN_EXPIRED',
                urgency: URGENCY.PLAN_EXPIRED + Math.min(exp !== null && exp < 0 ? Math.abs(exp) : 0, 30),
                title: 'Plano vencido',
                detail,
                memberId: m.id,
                member,
                paymentId: null,
                accessEventId: null,
                occurredAt: null,
            });
        }

        for (const m of planExpiring) {
            if (seenPlan.has(m.id)) continue;
            const member = withComputed(m, now);
            const d = member.daysToPlanExpiry;
            items.push({
                id: `plan-soon-${m.id}`,
                kind: 'PLAN_EXPIRING',
                urgency: URGENCY.PLAN_EXPIRING + (d !== null ? Math.max(0, 10 - d) : 0),
                title: 'Plano vencendo',
                detail: d !== null ? (d === 0 ? 'Vence hoje' : `Vence em ${d} dia(s)`) : 'Em breve',
                memberId: m.id,
                member,
                paymentId: null,
                accessEventId: null,
                occurredAt: null,
            });
        }

        const seenDenied = new Set<string>();
        for (const ev of deniedToday) {
            const key = ev.memberId ?? ev.id;
            if (seenDenied.has(key)) continue;
            seenDenied.add(key);
            const member = ev.member ? withComputed(ev.member, now) : null;
            items.push({
                id: `deny-${ev.id}`,
                kind: 'ACCESS_DENIED',
                urgency: URGENCY.ACCESS_DENIED,
                title: 'Entrada negada na catraca',
                detail: ev.reason ?? ev.denialCode ?? 'Acesso negado',
                memberId: ev.memberId,
                member,
                paymentId: null,
                accessEventId: ev.id,
                occurredAt: ev.occurredAt.toISOString(),
            });
        }

        for (const m of atRisk) {
            const member = withComputed(m, now);
            const days = member.daysAbsent;
            items.push({
                id: `risk-${m.id}`,
                kind: 'AT_RISK',
                urgency: URGENCY.AT_RISK + Math.min(days ?? settings.atRiskAfterDays, 30),
                title: 'Sem treinar',
                detail:
                    days === null
                        ? 'Nunca registrou presença'
                        : `${days} dia(s) sem treinar (meta: ${settings.atRiskAfterDays})`,
                memberId: m.id,
                member,
                paymentId: null,
                accessEventId: null,
                occurredAt: null,
            });
        }

        items.sort((a, b) => b.urgency - a.urgency || a.title.localeCompare(b.title, 'pt-BR'));

        const dismissals = await prismaClient.todayActionDismissal.findMany({
            where: { organizationId, dayYmd: today },
            select: { actionKey: true },
        });
        const hidden = new Set(dismissals.map((d) => d.actionKey));
        const visible = items.filter((i) => !hidden.has(i.id));
        const capped = visible.slice(0, ACTION_LIMIT);

        const urgent = capped.filter((i) => i.kind === 'PAYMENT_OVERDUE' || i.kind === 'PLAN_EXPIRED').length;

        return {
            date: today,
            stats: {
                total: capped.length,
                truncated: items.length > ACTION_LIMIT,
                urgent,
                checkInsToday,
                paymentsPaidToday: paidToday._count,
                revenueToday: Number(paidToday._sum.amount ?? 0),
                deniedToday: deniedToday.length,
            },
            pixEnabled,
            items: capped,
        };
    }

    async dismiss(organizationId: string, actionKey: string, userId?: string) {
        const key = actionKey.trim();
        if (!key) throw new GymError('Chave da ação é obrigatória.', 400);
        const dayYmd = todayYmd();
        await prismaClient.todayActionDismissal.upsert({
            where: {
                organizationId_actionKey_dayYmd: { organizationId, actionKey: key, dayYmd },
            },
            create: { organizationId, actionKey: key, dayYmd, dismissedById: userId ?? null },
            update: { dismissedAt: new Date(), dismissedById: userId ?? null },
        });
        return { message: 'Marcado como resolvido' };
    }
}

export { GymTodayActionsService };