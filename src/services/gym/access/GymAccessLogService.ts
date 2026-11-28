import { prismaClient } from '../../../config/prismaClient';
import { getEndOfDay, getStartOfDay, isValidDateString, parseLocalDate } from '../../../utils/dateUtils';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

class GymAccessLogService {
    async list(
        organizationId: string,
        params: { date?: string; result?: 'GRANTED' | 'DENIED' | 'ALL'; deviceId?: string; page?: number; limit?: number }
    ) {
        const page = Math.max(1, params.page ?? 1);
        const limit = Math.min(MAX_LIMIT, Math.max(1, params.limit ?? DEFAULT_LIMIT));
        const day = params.date && isValidDateString(params.date) ? parseLocalDate(params.date) : new Date();

        const where: Record<string, unknown> = {
            organizationId,
            occurredAt: { gte: getStartOfDay(day), lte: getEndOfDay(day) },
            method: { not: 'MANUAL' },
        };
        if (params.deviceId) where.deviceId = params.deviceId;
        if (params.result === 'GRANTED') where.result = 'GRANTED';
        if (params.result === 'DENIED') where.result = 'DENIED';

        const [logs, total] = await Promise.all([
            prismaClient.accessEvent.findMany({
                where,
                orderBy: { occurredAt: 'desc' },
                skip: (page - 1) * limit,
                take: limit,
                include: {
                    member: { select: { id: true, name: true } },
                    device: { select: { id: true, name: true } },
                },
            }),
            prismaClient.accessEvent.count({ where }),
        ]);

        const totalPages = Math.ceil(total / limit) || 1;
        return {
            logs: logs.map((l) => ({
                id: l.id,
                occurredAt: l.occurredAt,
                result: l.result,
                denialCode: l.denialCode,
                credentialType: l.credentialType,
                reason: l.reason,
                method: l.method,
                member: l.member,
                device: l.device,
            })),
            pagination: { page, limit, total, totalPages, hasNext: page < totalPages, hasPrev: page > 1 },
        };
    }
}

export { GymAccessLogService };