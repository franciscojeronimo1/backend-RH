import dayjs from 'dayjs';
import type { GymExpenseCategory } from '../../../generated/prisma/client';
import { prismaClient } from '../../config/prismaClient';
import { GymError } from './GymError';
import { dbDateToYmd, todayYmd, ymdToDbDate } from './gymDates';
import { fromCents, toCents } from './ownerDashboard';

type ExpenseInput = {
    amount: number;
    description: string;
    category?: GymExpenseCategory;
    paidOn: string;
    recurring?: boolean;
};

type RecurringInput = {
    amount: number;
    description: string;
    category?: GymExpenseCategory;
    dayOfMonth?: number;
};

function monthBounds(month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new GymError('Mês inválido. Use YYYY-MM.', 400);
    const startYmd = `${month}-01`;
    const endYmd = dayjs.utc(startYmd).endOf('month').format('YYYY-MM-DD');
    return { startYmd, endYmd, gte: ymdToDbDate(startYmd), lte: ymdToDbDate(endYmd) };
}

function paidOnForMonth(month: string, dayOfMonth: number) {
    const daysInMonth = dayjs.utc(`${month}-01`).daysInMonth();
    const day = Math.min(Math.max(1, dayOfMonth), Math.min(28, daysInMonth));
    return `${month}-${String(day).padStart(2, '0')}`;
}

type MoneyLike = number | string | { toString(): string };

function serializeExpense(row: {
    id: string;
    amount: MoneyLike;
    description: string;
    category: GymExpenseCategory;
    paidOn: Date;
    recurringExpenseId: string | null;
    recurringExpense?: { active: boolean } | null;
    createdAt: Date;
    updatedAt: Date;
}) {
    return {
        id: row.id,
        amount: fromCents(toCents(row.amount)),
        description: row.description,
        category: row.category,
        paidOn: dbDateToYmd(row.paidOn),
        recurringExpenseId: row.recurringExpenseId,
        recurringActive: row.recurringExpense?.active === true,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    };
}

const expenseWithRecurring = {
    recurringExpense: { select: { active: true } },
} as const;

function serializeRecurring(row: {
    id: string;
    amount: MoneyLike;
    description: string;
    category: GymExpenseCategory;
    dayOfMonth: number;
    active: boolean;
    createdAt: Date;
    updatedAt: Date;
}) {
    return {
        id: row.id,
        amount: fromCents(toCents(row.amount)),
        description: row.description,
        category: row.category,
        dayOfMonth: row.dayOfMonth,
        active: row.active,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    };
}

class GymExpensesService {
    /** Garante um lançamento no mês para cada despesa fixa ativa (idempotente). */
    private async materializeMonth(organizationId: string, month: string) {
        const [templates, skips] = await Promise.all([
            prismaClient.gymRecurringExpense.findMany({ where: { organizationId, active: true } }),
            prismaClient.gymRecurringExpenseSkip.findMany({
                where: { organizationId, month },
                select: { recurringExpenseId: true },
            }),
        ]);
        const skipped = new Set(skips.map((s) => s.recurringExpenseId));
        for (const t of templates) {
            if (skipped.has(t.id)) continue;
            const paidOn = paidOnForMonth(month, t.dayOfMonth);
            await prismaClient.gymExpense.upsert({
                where: {
                    organizationId_recurringExpenseId_paidOn: {
                        organizationId,
                        recurringExpenseId: t.id,
                        paidOn: ymdToDbDate(paidOn),
                    },
                },
                create: {
                    organizationId,
                    amount: t.amount,
                    description: t.description,
                    category: t.category,
                    paidOn: ymdToDbDate(paidOn),
                    recurringExpenseId: t.id,
                    createdById: t.createdById,
                },
                update: {},
            });
        }
    }

    async listForMonth(organizationId: string, month: string) {
        await this.materializeMonth(organizationId, month);
        const { gte, lte } = monthBounds(month);
        const rows = await prismaClient.gymExpense.findMany({
            where: { organizationId, paidOn: { gte, lte } },
            orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }],
            include: expenseWithRecurring,
        });
        return rows.map(serializeExpense);
    }

    async totalForMonth(organizationId: string, month: string) {
        await this.materializeMonth(organizationId, month);
        const { gte, lte } = monthBounds(month);
        const agg = await prismaClient.gymExpense.aggregate({
            where: { organizationId, paidOn: { gte, lte } },
            _sum: { amount: true },
            _count: true,
        });
        return {
            expensesTotal: fromCents(toCents(agg._sum.amount)),
            expenseCount: agg._count,
        };
    }

    async create(organizationId: string, data: ExpenseInput, userId?: string) {
        const description = data.description.trim();
        if (!description) throw new GymError('Descrição é obrigatória.', 400);
        if (data.amount <= 0 || data.amount > 1_000_000) throw new GymError('Valor inválido.', 400);
        const paidOn = data.paidOn.trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw new GymError('Data inválida.', 400);

        if (data.recurring) {
            const dayOfMonth = Math.min(28, Math.max(1, parseInt(paidOn.slice(8, 10), 10) || 1));
            const template = await prismaClient.gymRecurringExpense.create({
                data: {
                    organizationId,
                    amount: data.amount,
                    description,
                    category: data.category ?? 'OTHER',
                    dayOfMonth,
                    createdById: userId ?? null,
                },
            });
            const month = paidOn.slice(0, 7);
            await this.materializeMonth(organizationId, month);
            const created = await prismaClient.gymExpense.findFirst({
                where: {
                    organizationId,
                    recurringExpenseId: template.id,
                    paidOn: { gte: ymdToDbDate(`${month}-01`), lte: ymdToDbDate(dayjs.utc(`${month}-01`).endOf('month').format('YYYY-MM-DD')) },
                },
                include: expenseWithRecurring,
            });
            if (!created) throw new GymError('Não foi possível gerar o lançamento do mês.', 500);
            return serializeExpense(created);
        }

        const row = await prismaClient.gymExpense.create({
            data: {
                organizationId,
                amount: data.amount,
                description,
                category: data.category ?? 'OTHER',
                paidOn: ymdToDbDate(paidOn),
                createdById: userId ?? null,
            },
        });
        return serializeExpense(row);
    }

    /** Mês atual e meses seguintes já gerados acompanham o valor da despesa fixa. Meses passados ficam como estavam. */
    private async syncOpenRecurringExpenses(
        organizationId: string,
        recurringExpenseId: string,
        data: { amount?: number; description?: string; category?: GymExpenseCategory }
    ) {
        const from = ymdToDbDate(`${todayYmd().slice(0, 7)}-01`);
        const patch = {
            ...(data.amount !== undefined ? { amount: data.amount } : {}),
            ...(data.description !== undefined ? { description: data.description } : {}),
            ...(data.category !== undefined ? { category: data.category } : {}),
        };
        if (Object.keys(patch).length === 0) return;
        await prismaClient.gymExpense.updateMany({
            where: { organizationId, recurringExpenseId, paidOn: { gte: from } },
            data: patch,
        });
    }

    async update(organizationId: string, id: string, data: Partial<ExpenseInput>) {
        const existing = await prismaClient.gymExpense.findFirst({ where: { id, organizationId } });
        if (!existing) throw new GymError('Despesa não encontrada.', 404);
        if (data.amount !== undefined && (data.amount <= 0 || data.amount > 1_000_000)) {
            throw new GymError('Valor inválido.', 400);
        }
        const description = data.description !== undefined ? data.description.trim() : undefined;
        if (description !== undefined && !description) throw new GymError('Descrição é obrigatória.', 400);

        const row = await prismaClient.gymExpense.update({
            where: { id },
            data: {
                ...(data.amount !== undefined ? { amount: data.amount } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(data.category !== undefined ? { category: data.category } : {}),
                ...(data.paidOn !== undefined ? { paidOn: ymdToDbDate(data.paidOn) } : {}),
            },
            include: expenseWithRecurring,
        });

        const paidYmd = dbDateToYmd(row.paidOn);
        const currentMonth = todayYmd().slice(0, 7);
        if (existing.recurringExpenseId && paidYmd && paidYmd.slice(0, 7) >= currentMonth) {
            const template = await prismaClient.gymRecurringExpense.findFirst({
                where: { id: existing.recurringExpenseId, organizationId, active: true },
            });
            if (template) {
                await prismaClient.gymRecurringExpense.update({
                    where: { id: template.id },
                    data: {
                        ...(data.amount !== undefined ? { amount: data.amount } : {}),
                        ...(description !== undefined ? { description } : {}),
                        ...(data.category !== undefined ? { category: data.category } : {}),
                    },
                });
                await this.syncOpenRecurringExpenses(organizationId, template.id, {
                    amount: data.amount,
                    description,
                    category: data.category,
                });
            }
        }

        const fresh = await prismaClient.gymExpense.findFirst({
            where: { id, organizationId },
            include: expenseWithRecurring,
        });
        return serializeExpense(fresh ?? row);
    }

    async remove(organizationId: string, id: string) {
        const existing = await prismaClient.gymExpense.findFirst({ where: { id, organizationId } });
        if (!existing) throw new GymError('Despesa não encontrada.', 404);
        const paidYmd = dbDateToYmd(existing.paidOn);
        if (!paidYmd) throw new GymError('Despesa sem data válida.', 400);
        const month = paidYmd.slice(0, 7);
        await prismaClient.$transaction(async (tx) => {
            await tx.gymExpense.delete({ where: { id } });
            if (existing.recurringExpenseId) {
                await tx.gymRecurringExpenseSkip.upsert({
                    where: {
                        recurringExpenseId_month: {
                            recurringExpenseId: existing.recurringExpenseId,
                            month,
                        },
                    },
                    create: {
                        organizationId,
                        recurringExpenseId: existing.recurringExpenseId,
                        month,
                    },
                    update: {},
                });
            }
        });
        return { message: 'Despesa removida' };
    }

    async listRecurring(organizationId: string) {
        const rows = await prismaClient.gymRecurringExpense.findMany({
            where: { organizationId, active: true },
            orderBy: { description: 'asc' },
        });
        return rows.map(serializeRecurring);
    }

    async createRecurring(organizationId: string, data: RecurringInput, userId?: string) {
        const description = data.description.trim();
        if (!description) throw new GymError('Descrição é obrigatória.', 400);
        if (data.amount <= 0 || data.amount > 1_000_000) throw new GymError('Valor inválido.', 400);
        const dayOfMonth = Math.min(28, Math.max(1, data.dayOfMonth ?? 1));
        const row = await prismaClient.gymRecurringExpense.create({
            data: {
                organizationId,
                amount: data.amount,
                description,
                category: data.category ?? 'OTHER',
                dayOfMonth,
                createdById: userId ?? null,
            },
        });
        return serializeRecurring(row);
    }

    async updateRecurring(organizationId: string, id: string, data: Partial<RecurringInput & { active: boolean }>) {
        const existing = await prismaClient.gymRecurringExpense.findFirst({ where: { id, organizationId } });
        if (!existing) throw new GymError('Despesa fixa não encontrada.', 404);
        if (data.amount !== undefined && (data.amount <= 0 || data.amount > 1_000_000)) {
            throw new GymError('Valor inválido.', 400);
        }
        const description = data.description !== undefined ? data.description.trim() : undefined;
        if (description !== undefined && !description) throw new GymError('Descrição é obrigatória.', 400);

        const row = await prismaClient.gymRecurringExpense.update({
            where: { id },
            data: {
                ...(data.amount !== undefined ? { amount: data.amount } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(data.category !== undefined ? { category: data.category } : {}),
                ...(data.dayOfMonth !== undefined
                    ? { dayOfMonth: Math.min(28, Math.max(1, data.dayOfMonth)) }
                    : {}),
                ...(data.active !== undefined ? { active: data.active } : {}),
            },
        });
        if (row.active) {
            await this.syncOpenRecurringExpenses(organizationId, row.id, {
                amount: data.amount,
                description,
                category: data.category,
            });
        }
        return serializeRecurring(row);
    }

    async stopRecurring(organizationId: string, id: string) {
        const existing = await prismaClient.gymRecurringExpense.findFirst({ where: { id, organizationId } });
        if (!existing) throw new GymError('Despesa fixa não encontrada.', 404);
        await prismaClient.gymRecurringExpense.update({
            where: { id },
            data: { active: false },
        });
        return { message: 'Despesa fixa desativada' };
    }
}

export { GymExpensesService };