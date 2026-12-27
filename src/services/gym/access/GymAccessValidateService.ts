import type { AccessDenialCode, CredentialType } from '../../../../generated/prisma/enums';
import { prismaClient } from '../../../config/prismaClient';
import { parseLocalDate, diffCalendarDaysInAppTimezone } from '../../../utils/dateUtils';
import { GymSettingsService } from '../GymSettingsService';
import { accessPassbackWindowMs } from '../memberRules';
import { memberPublicSelect } from '../GymMembersService';
import { dbDateToYmd, todayYmd, ymdToDbDate } from '../gymDates';
import { GymAccessCredentialService } from './GymAccessCredentialService';

export interface ValidateInput {
    organizationId: string;
    deviceId: string;
    credentialType: CredentialType;
    value: string;
}

export interface ValidateResult {
    allow: boolean;
    studentName: string | null;
    message: string;
    denialCode: AccessDenialCode;
    memberId: string | null;
    eventId: string;
}

const DISPLAY: Record<AccessDenialCode, string> = {
    OK: 'Acesso liberado',
    INADIMPLENTE: 'Procure a recepção',
    INATIVO: 'Acesso bloqueado',
    NAO_ENCONTRADO: 'Credencial não encontrada',
    FORA_DO_HORARIO: 'Fora do horário',
    DUPLICADO: 'Entrada já registrada',
    CREDENCIAL_INATIVA: 'Credencial inativa',
};

class GymAccessValidateService {
    private credentials = new GymAccessCredentialService();

    async validate(input: ValidateInput): Promise<ValidateResult> {
        const settings = await new GymSettingsService().get(input.organizationId);
        const now = new Date();
        const match = await this.credentials.findMemberByCredential(input.organizationId, input.credentialType, input.value);

        const deny = async (code: AccessDenialCode, memberId: string | null, name: string | null, detail?: string) => {
            const event = await prismaClient.accessEvent.create({
                data: {
                    organizationId: input.organizationId,
                    deviceId: input.deviceId,
                    memberId,
                    method: input.credentialType === 'CARD' ? 'CARD' : input.credentialType === 'FINGERPRINT' ? 'FINGERPRINT' : 'PASSWORD',
                    direction: 'IN',
                    result: 'DENIED',
                    credentialType: input.credentialType,
                    denialCode: code,
                    reason: detail ?? DISPLAY[code],
                    occurredAt: now,
                },
            });
            // Telegram: ignora ruído (não encontrado / anti-passback)
            if (code !== 'NAO_ENCONTRADO' && code !== 'DUPLICADO') {
                const who = name?.trim() || 'Desconhecido';
                const why = detail ?? DISPLAY[code];
                void import('../telegram/GymTelegramService')
                    .then(({ GymTelegramService }) =>
                        new GymTelegramService().notify(
                            input.organizationId,
                            'access_denied',
                            `Acesso negado\n${who}\n${why}`
                        )
                    )
                    .catch((e) => console.error('[telegram] access_denied:', e));
            }
            return {
                allow: false,
                studentName: name,
                message: DISPLAY[code],
                denialCode: code,
                memberId,
                eventId: event.id,
            };
        };

        if (!match) {
            return deny('NAO_ENCONTRADO', null, null);
        }

        const member = await prismaClient.member.findFirst({
            where: { id: match.memberId, organizationId: input.organizationId },
            select: memberPublicSelect,
        });
        if (!member) return deny('NAO_ENCONTRADO', null, null);

        if (member.memberStatus === 'INACTIVE') {
            return deny('INATIVO', member.id, member.name, 'Aluno inativo');
        }

        const planYmd = dbDateToYmd(member.planExpiresAt);
        if (planYmd) {
            const daysToExpiry = diffCalendarDaysInAppTimezone(now, parseLocalDate(planYmd));
            if (daysToExpiry < -settings.planExpiredGraceDays) {
                return deny('INADIMPLENTE', member.id, member.name, 'Plano vencido');
            }
        }

        if (settings.accessBlockOnOverdue) {
            const today = ymdToDbDate(todayYmd());
            const overdue = await prismaClient.payment.count({
                where: { organizationId: input.organizationId, memberId: member.id, status: 'PENDING', dueDate: { lt: today } },
            });
            if (overdue > 0) {
                return deny('INADIMPLENTE', member.id, member.name, 'Mensalidade em atraso');
            }
        }

        const passbackMs = accessPassbackWindowMs(settings.accessPassbackEnabled, settings.accessPassbackMinutes);
        if (passbackMs > 0) {
            const recent = await prismaClient.accessEvent.findFirst({
                where: {
                    organizationId: input.organizationId,
                    memberId: member.id,
                    deviceId: input.deviceId,
                    direction: 'IN',
                    result: 'GRANTED',
                    occurredAt: { gte: new Date(now.getTime() - passbackMs) },
                },
                orderBy: { occurredAt: 'desc' },
            });
            if (recent) {
                return deny('DUPLICADO', member.id, member.name);
            }
        }

        // INACTIVE já foi negado acima; aqui só ACTIVE | AT_RISK.
        const wasAtRisk = member.memberStatus === 'AT_RISK';
        const [event, updated] = await prismaClient.$transaction([
            prismaClient.accessEvent.create({
                data: {
                    organizationId: input.organizationId,
                    deviceId: input.deviceId,
                    memberId: member.id,
                    method: input.credentialType === 'CARD' ? 'CARD' : input.credentialType === 'FINGERPRINT' ? 'FINGERPRINT' : 'PASSWORD',
                    direction: 'IN',
                    result: 'GRANTED',
                    credentialType: input.credentialType,
                    denialCode: 'OK',
                    reason: 'OK',
                    occurredAt: now,
                },
            }),
            prismaClient.member.update({
                where: { id: member.id },
                data: {
                    lastCheckInAt: now,
                    ...(wasAtRisk && settings.autoReactivateOnCheckIn
                        ? {
                              memberStatus: 'ACTIVE',
                              statusChangedAt: now,
                              activeSince: now,
                              deactivatedAt: null,
                              deactivationReason: null,
                          }
                        : {}),
                },
                select: memberPublicSelect,
            }),
        ]);

        void updated;
        const firstName = member.name.trim().split(/\s+/)[0] ?? member.name;
        const message = wasAtRisk ? `Bem-vindo de volta, ${firstName}` : `Bem-vindo, ${firstName}`;

        return {
            allow: true,
            studentName: member.name,
            message,
            denialCode: 'OK',
            memberId: member.id,
            eventId: event.id,
        };
    }

}

export { GymAccessValidateService };