import { prismaClient } from '../../config/prismaClient';
import type { PlannedNotification } from './memberRules';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const DEFAULT_HISTORY_DAYS = 90;
const MAX_HISTORY_DAYS = 365;
/** Avisos já lidos mais antigos que isso são apagados no job de regras (não acumulam para sempre). */
const PRUNE_READ_OLDER_THAN_DAYS = 120;

function startOfDayWindow(days: number): Date {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - days);
    return d;
}

class GymNotificationService {
    /** Cria avisos ignorando os que já existem (mesma dedupeKey). Retorna quantos foram criados. */
    async createMany(
        organizationId: string,
        items: Array<PlannedNotification & { memberId?: string | null }>
    ): Promise<number> {
        if (items.length === 0) return 0;
        const result = await prismaClient.notification.createMany({
            data: items.map((n) => ({
                organizationId,
                memberId: n.memberId ?? null,
                type: n.type,
                title: n.title,
                message: n.message,
                dedupeKey: n.dedupeKey,
            })),
            skipDuplicates: true,
        });
        return result.count;
    }

    async list(
        organizationId: string,
        params: { unreadOnly?: boolean; readOnly?: boolean; days?: number; page?: number; limit?: number }
    ) {
        const page = Math.max(1, params.page ?? 1);
        const limit = Math.min(MAX_LIMIT, Math.max(1, params.limit ?? DEFAULT_LIMIT));
        const unreadOnly = params.unreadOnly === true;
        const readOnly = params.readOnly === true;
        let historyDays: number | undefined;
        if (params.days != null && Number.isFinite(params.days)) {
            historyDays = Math.min(MAX_HISTORY_DAYS, Math.max(1, Math.floor(params.days)));
        } else if (readOnly) {
            historyDays = DEFAULT_HISTORY_DAYS;
        }
        const where = {
            organizationId,
            ...(unreadOnly ? { readAt: null } : {}),
            ...(readOnly ? { readAt: { not: null } } : {}),
            ...(historyDays ? { createdAt: { gte: startOfDayWindow(historyDays) } } : {}),
        };
        const [notifications, total, unreadCount] = await Promise.all([
            prismaClient.notification.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * limit,
                take: limit,
                include: { member: { select: { id: true, name: true, phone: true, memberStatus: true } } },
            }),
            prismaClient.notification.count({ where }),
            this.unreadCount(organizationId),
        ]);
        const totalPages = Math.ceil(total / limit) || 1;
        return {
            notifications,
            unreadCount,
            historyDays: historyDays ?? null,
            pagination: { page, limit, total, totalPages, hasNext: page < totalPages, hasPrev: page > 1 },
        };
    }

    /** Remove avisos já lidos muito antigos (histórico na UI é só ~90 dias). */
    async pruneOldRead(organizationId: string, olderThanDays = PRUNE_READ_OLDER_THAN_DAYS) {
        const cutoff = startOfDayWindow(olderThanDays);
        const result = await prismaClient.notification.deleteMany({
            where: {
                organizationId,
                readAt: { not: null },
                createdAt: { lt: cutoff },
            },
        });
        return result.count;
    }

    unreadCount(organizationId: string) {
        return prismaClient.notification.count({ where: { organizationId, readAt: null } });
    }

    async markRead(organizationId: string, id: string) {
        const result = await prismaClient.notification.updateMany({
            where: { id, organizationId, readAt: null },
            data: { readAt: new Date() },
        });
        return { updated: result.count };
    }

    async markAllRead(organizationId: string) {
        const result = await prismaClient.notification.updateMany({
            where: { organizationId, readAt: null },
            data: { readAt: new Date() },
        });
        return { updated: result.count };
    }
}

export { GymNotificationService };
