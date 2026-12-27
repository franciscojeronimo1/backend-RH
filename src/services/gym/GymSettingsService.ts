import { prismaClient } from '../../config/prismaClient';
import { DEFAULT_GYM_SETTINGS } from './memberRules';
import { GymError } from './GymError';

export interface UpdateGymSettingsData {
    atRiskAfterDays?: number;
    inactiveAfterDays?: number;
    autoDeactivate?: boolean;
    autoReactivateOnCheckIn?: boolean;
    planExpiringNoticeDays?: number;
    deactivateOnPlanExpired?: boolean;
    planExpiredGraceDays?: number;
    notifyAtRisk?: boolean;
    accessPassbackEnabled?: boolean;
    accessPassbackMinutes?: number;
    accessBlockOnOverdue?: boolean;
    telegramDigestEnabled?: boolean;
    telegramDigestHour?: number;
    telegramAlertPixPaid?: boolean;
    telegramAlertAccessDenied?: boolean;
    telegramAlertPlanExpiring?: boolean;
    telegramAlertAtRisk?: boolean;
    telegramAlertExpense?: boolean;
}

class GymSettingsService {
    /** Busca as regras da academia, criando com os padrões na primeira vez. */
    async get(organizationId: string) {
        const existing = await prismaClient.gymSettings.findUnique({ where: { organizationId } });
        if (existing) return existing;
        return prismaClient.gymSettings.upsert({
            where: { organizationId },
            update: {},
            create: { organizationId, ...DEFAULT_GYM_SETTINGS },
        });
    }

    async update(organizationId: string, data: UpdateGymSettingsData) {
        const current = await this.get(organizationId);
        const atRisk = data.atRiskAfterDays ?? current.atRiskAfterDays;
        const inactive = data.inactiveAfterDays ?? current.inactiveAfterDays;
        if (inactive <= atRisk) {
            throw new GymError('Os dias para desativar precisam ser maiores que os dias para marcar "em risco"', 400);
        }
        if (data.telegramDigestHour !== undefined) {
            const h = data.telegramDigestHour;
            if (!Number.isInteger(h) || h < 0 || h > 23) {
                throw new GymError('Horário do resumo Telegram deve ser entre 0 e 23', 400);
            }
        }
        return prismaClient.gymSettings.update({ where: { organizationId }, data });
    }

    /** Resposta segura pro front (sem código de vínculo). */
    toPublic(settings: Awaited<ReturnType<GymSettingsService['get']>>) {
        const { telegramLinkCode: _c, telegramLinkCodeExpiresAt: _e, ...rest } = settings;
        void _c;
        void _e;
        return {
            ...rest,
            telegramConnected: !!settings.telegramChatId,
            telegramChatId: settings.telegramChatId ? 'linked' : null,
        };
    }
}

export { GymSettingsService };
