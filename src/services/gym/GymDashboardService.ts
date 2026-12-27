import dayjs from 'dayjs';
import 'dayjs/locale/pt-br';
import { prismaClient } from '../../config/prismaClient';
import { APP_TIMEZONE, formatLocalDate, getStartOfDay } from '../../utils/dateUtils';
import { GymSettingsService } from './GymSettingsService';
import { GymEvaluationService } from './GymEvaluationService';
import { GymNotificationService } from './GymNotificationService';
import { memberPublicSelect, withComputed } from './GymMembersService';
import { dbDateToYmd, ymdToDbDate } from './gymDates';
import { buildDebtors, buildMonthlySeries, fromCents, lastMonths, toCents } from './ownerDashboard';
import { GymExpensesService } from './GymExpensesService';
import { financeMonthWindow, type FinancePaymentKind } from './financeMonthWindow';

export type FinancePaymentListQuery = { page: number; limit: number; q: string };

export { parseFinancePaymentKind, type FinancePaymentKind } from './financeMonthWindow';

/** Meses no gráfico do painel do dono (incluindo o atual). */
const CHART_MONTHS = 6;

/** Se o job não rodou nas últimas 6h (ex.: servidor serverless dormindo), avalia ao abrir o painel. */
const LAZY_EVALUATION_INTERVAL_MS = 6 * 60 * 60 * 1000;

class GymDashboardService {
    /** `includeFinance`: receita, em aberto e inadimplentes só para administradores. */
    async execute(organizationId: string, options: { includeFinance?: boolean } = {}) {
        const settingsService = new GymSettingsService();
        let settings = await settingsService.get(organizationId);

        await new GymEvaluationService().evaluateOrganization(organizationId, {
            minIntervalMs: LAZY_EVALUATION_INTERVAL_MS,
        });
        settings = await settingsService.get(organizationId);

        const nowSp = dayjs().tz(APP_TIMEZONE);
        const todayStart = getStartOfDay(new Date());
        const weekStart = nowSp.subtract(6, 'day').startOf('day').toDate();
        const monthStart = nowSp.startOf('month').toDate();
        const todayYmd = nowSp.format('YYYY-MM-DD');
        const today = ymdToDbDate(todayYmd);
        const planLimit = ymdToDbDate(nowSp.add(settings.planExpiringNoticeDays, 'day').format('YYYY-MM-DD'));

        const [
            activeCount,
            atRiskCount,
            inactiveCount,
            deactivatedThisMonth,
            checkInsToday,
            weekCheckIns,
            plansExpiringSoon,
            plansExpired,
            paymentsOverdue,
            atRiskMembers,
            unreadNotifications,
            recentNotifications,
            extra,
        ] = await Promise.all([
            prismaClient.member.count({ where: { organizationId, memberStatus: 'ACTIVE' } }),
            prismaClient.member.count({ where: { organizationId, memberStatus: 'AT_RISK' } }),
            prismaClient.member.count({ where: { organizationId, memberStatus: 'INACTIVE' } }),
            prismaClient.member.count({
                where: { organizationId, memberStatus: 'INACTIVE', deactivatedAt: { gte: monthStart } },
            }),
            prismaClient.accessEvent.count({
                where: { organizationId, result: 'GRANTED', direction: 'IN', occurredAt: { gte: todayStart } },
            }),
            prismaClient.accessEvent.findMany({
                where: { organizationId, result: 'GRANTED', direction: 'IN', occurredAt: { gte: weekStart } },
                select: { occurredAt: true },
            }),
            prismaClient.member.count({
                where: { organizationId, memberStatus: { not: 'INACTIVE' }, planExpiresAt: { gte: today, lte: planLimit } },
            }),
            prismaClient.member.count({
                where: { organizationId, memberStatus: { not: 'INACTIVE' }, planExpiresAt: { lt: today } },
            }),
            prismaClient.payment.count({ where: { organizationId, status: 'PENDING', dueDate: { lt: today } } }),
            prismaClient.member.findMany({
                where: { organizationId, memberStatus: 'AT_RISK' },
                select: memberPublicSelect,
                orderBy: [{ lastCheckInAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
                take: 10,
            }),
            new GymNotificationService().unreadCount(organizationId),
            prismaClient.notification.findMany({
                where: { organizationId, readAt: null },
                orderBy: { createdAt: 'desc' },
                take: 8,
                include: { member: { select: { id: true, name: true, phone: true, memberStatus: true } } },
            }),
            prismaClient.member.count({ where: { organizationId, createdAt: { gte: monthStart } } }),
        ]);
        const newThisMonth = extra;

        const finance = options.includeFinance ? await this.finance(organizationId, nowSp, today) : null;

        // Presenças por dia (últimos 7 dias) para o gráfico
        const byDay = new Map<string, number>();
        for (let i = 6; i >= 0; i--) byDay.set(nowSp.subtract(i, 'day').format('YYYY-MM-DD'), 0);
        for (const c of weekCheckIns) {
            const key = formatLocalDate(c.occurredAt);
            if (byDay.has(key)) byDay.set(key, (byDay.get(key) ?? 0) + 1);
        }

        const now = new Date();
        return {
            lastEvaluatedAt: settings.lastEvaluatedAt,
            rules: {
                atRiskAfterDays: settings.atRiskAfterDays,
                inactiveAfterDays: settings.inactiveAfterDays,
                autoDeactivate: settings.autoDeactivate,
            },
            totals: {
                active: activeCount,
                atRisk: atRiskCount,
                inactive: inactiveCount,
                deactivatedThisMonth,
                newThisMonth,
                checkInsToday,
                checkInsWeek: weekCheckIns.length,
                plansExpiringSoon,
                plansExpired,
                paymentsOverdue,
                unreadNotifications,
            },
            checkInsByDay: Array.from(byDay.entries()).map(([date, count]) => ({ date, count })),
            atRiskMembers: atRiskMembers.map((m) => withComputed(m, now)),
            recentNotifications,
            finance,
        };
    }

    /** Números de dinheiro e séries mensais do painel do dono. */
    private async finance(organizationId: string, nowSp: dayjs.Dayjs, today: Date) {
        const monthStart = nowSp.startOf('month').toDate();
        const months = lastMonths(nowSp.format('YYYY-MM'), CHART_MONTHS);
        const chartStart = nowSp.subtract(CHART_MONTHS - 1, 'month').startOf('month').toDate();

        const [paidMonth, openAgg, overdueAgg, overdueRows, paidSeries, newSeries, deactSeries] = await Promise.all([
            prismaClient.payment.aggregate({
                where: { organizationId, status: 'PAID', paidAt: { gte: monthStart } },
                _sum: { amount: true },
                _count: true,
            }),
            prismaClient.payment.aggregate({
                where: { organizationId, status: 'PENDING', dueDate: { gte: today } },
                _sum: { amount: true },
                _count: true,
            }),
            prismaClient.payment.aggregate({
                where: { organizationId, status: 'PENDING', dueDate: { lt: today } },
                _sum: { amount: true },
                _count: true,
            }),
            prismaClient.payment.findMany({
                where: { organizationId, status: 'PENDING', dueDate: { lt: today } },
                select: {
                    memberId: true,
                    amount: true,
                    dueDate: true,
                    member: { select: { name: true, phone: true, memberStatus: true } },
                },
                orderBy: { dueDate: 'asc' },
                take: 5000,
            }),
            prismaClient.payment.findMany({
                where: { organizationId, status: 'PAID', paidAt: { gte: chartStart } },
                select: { amount: true, paidAt: true },
            }),
            prismaClient.member.findMany({
                where: { organizationId, createdAt: { gte: chartStart } },
                select: { createdAt: true },
            }),
            prismaClient.member.findMany({
                where: { organizationId, memberStatus: 'INACTIVE', deactivatedAt: { gte: chartStart } },
                select: { deactivatedAt: true },
            }),
        ]);

        const todayYmd = dbDateToYmd(today)!;
        const debtors = buildDebtors(
            overdueRows.map((p) => ({ ...p, dueDate: dbDateToYmd(p.dueDate)! })),
            todayYmd,
            10
        );
        return {
            revenueThisMonth: fromCents(toCents(paidMonth._sum.amount)),
            paymentsPaidThisMonth: paidMonth._count,
            openAmount: fromCents(toCents(openAgg._sum.amount)),
            openCount: openAgg._count,
            overdueAmount: fromCents(toCents(overdueAgg._sum.amount)),
            overdueCount: overdueAgg._count,
            debtorsCount: debtors.total,
            debtors: debtors.list,
            monthly: buildMonthlySeries(
                months,
                { paidPayments: paidSeries, newMembers: newSeries, deactivations: deactSeries },
                (d) => dayjs(d).tz(APP_TIMEZONE).format('YYYY-MM')
            ),
        };
    }

    /**
     * Resumo dos 3 KPIs por mês-calendário (receita recebida, a vencer no mês, vencidas no mês).
     * Inadimplentes/gráfico do painel continuam visão atual.
     */
    private monthPaymentWhere(organizationId: string, month: string, kind: FinancePaymentKind) {
        const todayYmd = dayjs().tz(APP_TIMEZONE).format('YYYY-MM-DD');
        const window = financeMonthWindow(month, todayYmd);
        if (kind === 'paid') {
            return {
                organizationId,
                status: 'PAID' as const,
                paidAt: { gte: window.paidStart, lte: window.paidEnd },
            };
        }
        if (kind === 'open') {
            if (!window.openActive) return null;
            return {
                organizationId,
                status: 'PENDING' as const,
                dueDate: { gte: window.openDueFrom, lte: window.monthEnd },
            };
        }
        return {
            organizationId,
            status: 'PENDING' as const,
            dueDate: { gte: window.monthStart, lte: window.monthEnd, lt: window.today },
        };
    }

    async financeMonthSummary(organizationId: string, month: string) {
        const window = financeMonthWindow(month, dayjs().tz(APP_TIMEZONE).format('YYYY-MM-DD'));
        const paidWhere = this.monthPaymentWhere(organizationId, month, 'paid')!;
        const openWhere = this.monthPaymentWhere(organizationId, month, 'open');
        const overdueWhere = this.monthPaymentWhere(organizationId, month, 'overdue')!;
        const emptyOpen = { _sum: { amount: null }, _count: 0 };

        const [paidAgg, openAgg, overdueAgg] = await Promise.all([
            prismaClient.payment.aggregate({
                where: paidWhere,
                _sum: { amount: true },
                _count: true,
            }),
            openWhere
                ? prismaClient.payment.aggregate({
                      where: openWhere,
                      _sum: { amount: true },
                      _count: true,
                  })
                : Promise.resolve(emptyOpen),
            prismaClient.payment.aggregate({
                where: overdueWhere,
                _sum: { amount: true },
                _count: true,
            }),
        ]);

        const label = dayjs.utc(window.startYmd).locale('pt-br').format('MMM/YY');

        const { expensesTotal, expenseCount } = await new GymExpensesService().totalForMonth(organizationId, month);
        const revenue = fromCents(toCents(paidAgg._sum.amount));
        const netBalance = fromCents(toCents(revenue) - toCents(expensesTotal));

        return {
            month,
            label,
            revenue,
            paymentsPaid: paidAgg._count,
            openAmount: fromCents(toCents(openAgg._sum.amount)),
            openCount: openAgg._count,
            overdueAmount: fromCents(toCents(overdueAgg._sum.amount)),
            overdueCount: overdueAgg._count,
            expensesTotal,
            expenseCount,
            netBalance,
        };
    }

    /** Mensalidades que formam um dos totais do mês: pagas, ainda no prazo ou vencidas. */
    async financeMonthPayments(
        organizationId: string,
        month: string,
        kind: FinancePaymentKind,
        query: FinancePaymentListQuery
    ) {
        financeMonthWindow(month, dayjs().tz(APP_TIMEZONE).format('YYYY-MM-DD'));
        const where = this.monthPaymentWhere(organizationId, month, kind);
        const empty = {
            kind,
            month,
            count: 0,
            total: 0,
            matchedCount: 0,
            page: query.page,
            limit: query.limit,
            hasMore: false,
            payments: [],
        };
        if (!where) return empty;

        const listWhere = query.q
            ? { ...where, member: { name: { contains: query.q, mode: 'insensitive' as const } } }
            : where;
        const skip = (query.page - 1) * query.limit;

        const [rows, monthAgg, matchedAgg] = await Promise.all([
            prismaClient.payment.findMany({
                where: listWhere,
                select: {
                    id: true,
                    memberId: true,
                    amount: true,
                    dueDate: true,
                    status: true,
                    method: true,
                    paidAt: true,
                    member: { select: { name: true } },
                    membership: { select: { planName: true } },
                },
                orderBy: kind === 'paid' ? [{ paidAt: 'desc' }, { createdAt: 'desc' }] : [{ dueDate: 'asc' }, { createdAt: 'asc' }],
                skip,
                take: query.limit,
            }),
            prismaClient.payment.aggregate({
                where,
                _sum: { amount: true },
                _count: true,
            }),
            query.q
                ? prismaClient.payment.aggregate({
                      where: listWhere,
                      _count: true,
                  })
                : Promise.resolve(null),
        ]);

        const matchedCount = matchedAgg ? matchedAgg._count : monthAgg._count;
        return {
            kind,
            month,
            count: monthAgg._count,
            total: fromCents(toCents(monthAgg._sum.amount)),
            matchedCount,
            page: query.page,
            limit: query.limit,
            hasMore: skip + rows.length < matchedCount,
            payments: rows.map((row) => ({
                id: row.id,
                memberId: row.memberId,
                memberName: row.member.name,
                planName: row.membership?.planName ?? null,
                amount: fromCents(toCents(row.amount)),
                dueDate: dbDateToYmd(row.dueDate),
                status: row.status,
                method: row.method,
                paidAt: row.paidAt ? row.paidAt.toISOString() : null,
            })),
        };
    }
}

export { GymDashboardService };
