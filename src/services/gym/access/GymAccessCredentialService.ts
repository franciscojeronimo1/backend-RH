import { randomInt } from 'crypto';
import type { CredentialType } from '../../../../generated/prisma/enums';
import { prismaClient } from '../../../config/prismaClient';
import { GymError } from '../GymError';
import { rethrowUnique } from '../gymPrismaErrors';
import { GymMembersService } from '../GymMembersService';
import { syncPasswordCredential } from './syncPasswordCredential';

const PUBLIC_SELECT = {
    id: true,
    type: true,
  identifier: true,
    label: true,
    fingerIndex: true,
    deviceId: true,
    deviceUserId: true,
    active: true,
    createdAt: true,
    updatedAt: true,
} as const;

class GymAccessCredentialService {
    async listForMember(organizationId: string, memberId: string) {
        await new GymMembersService().findOrFail(organizationId, memberId);
        const rows = await prismaClient.memberCredential.findMany({
            where: { organizationId, memberId },
            select: PUBLIC_SELECT,
            orderBy: [{ type: 'asc' }, { createdAt: 'asc' }],
        });
        const enrollPending = await prismaClient.credentialEnrollRequest.findFirst({
            where: { organizationId, memberId, status: 'PENDING' },
            select: { id: true, fingerIndex: true, label: true, createdAt: true, deviceId: true },
        });
        return { credentials: rows, enrollPending };
    }

    async rotatePassword(organizationId: string, memberId: string) {
        const code = await new GymMembersService().generateAccessCode(organizationId);
        try {
            await prismaClient.member.update({
                where: { id: memberId },
                data: { accessCode: code },
            });
            await syncPasswordCredential(organizationId, memberId, code);
            return { accessCode: code };
        } catch (error) {
            rethrowUnique(error, { accessCode: 'Senha já em uso' });
            throw error;
        }
    }

    async setPassword(organizationId: string, memberId: string, accessCode: string) {
        const digits = accessCode.replace(/\D/g, '');
        if (digits.length < 4 || digits.length > 8) {
            throw new GymError('A senha deve ter de 4 a 8 dígitos', 400);
        }
        await new GymMembersService().findOrFail(organizationId, memberId);
        try {
            await prismaClient.member.update({ where: { id: memberId }, data: { accessCode: digits } });
            await syncPasswordCredential(organizationId, memberId, digits);
            return { accessCode: digits };
        } catch (error) {
            rethrowUnique(error, { accessCode: 'Senha já em uso por outro aluno' });
            throw error;
        }
    }

    async upsertCard(organizationId: string, memberId: string, cardNumber: string, label?: string | null) {
        const value = cardNumber.replace(/\s/g, '').trim();
        if (!value) throw new GymError('Informe o número do cartão', 400);
        await new GymMembersService().findOrFail(organizationId, memberId);
        try {
            const row = await prismaClient.memberCredential.upsert({
                where: {
                    organizationId_type_identifier: { organizationId, type: 'CARD', identifier: value },
                },
                create: {
                    organizationId,
                    memberId,
                    type: 'CARD',
                    identifier: value,
                    label: label ?? null,
                    active: true,
                },
                update: { memberId, label: label ?? undefined, active: true },
                select: PUBLIC_SELECT,
            });
            return row;
        } catch (error) {
            rethrowUnique(error, { identifier: 'Cartão já vinculado a outro aluno' });
            throw error;
        }
    }

    async setActive(organizationId: string, credentialId: string, active: boolean) {
        const row = await prismaClient.memberCredential.findFirst({ where: { id: credentialId, organizationId } });
        if (!row) throw new GymError('Credencial não encontrada', 404);
        return prismaClient.memberCredential.update({
            where: { id: credentialId },
            data: { active },
            select: PUBLIC_SELECT,
        });
    }

    async requestFingerprintEnroll(
        organizationId: string,
        memberId: string,
        opts: { fingerIndex?: number | null; label?: string | null; deviceId?: string | null; requestedById?: string }
    ) {
        await new GymMembersService().findOrFail(organizationId, memberId);
        const pending = await prismaClient.credentialEnrollRequest.findFirst({
            where: { organizationId, memberId, status: 'PENDING' },
        });
        if (pending) throw new GymError('Já existe um cadastro de digital pendente para este aluno', 409);

        const req = await prismaClient.credentialEnrollRequest.create({
            data: {
                organizationId,
                memberId,
                deviceId: opts.deviceId ?? null,
                requestedById: opts.requestedById ?? null,
                fingerIndex: opts.fingerIndex ?? randomInt(0, 10),
                label: opts.label?.trim() || null,
                status: 'PENDING',
            },
        });
        return req;
    }

    async listPendingEnrollments(organizationId: string, deviceId?: string) {
        return prismaClient.credentialEnrollRequest.findMany({
            where: {
                organizationId,
                status: 'PENDING',
                ...(deviceId ? { OR: [{ deviceId }, { deviceId: null }] } : {}),
            },
            include: { member: { select: { id: true, name: true } } },
            orderBy: { createdAt: 'asc' },
            take: 20,
        });
    }

    async completeEnrollment(
        organizationId: string,
        enrollmentId: string,
        data: { template: string; deviceUserId?: string | null; identifier?: string | null }
    ) {
        const enroll = await prismaClient.credentialEnrollRequest.findFirst({
            where: { id: enrollmentId, organizationId, status: 'PENDING' },
        });
        if (!enroll) throw new GymError('Solicitação de cadastro não encontrada', 404);

        const identifier = data.identifier?.trim() || data.deviceUserId?.trim() || enroll.memberId.slice(0, 8);

        const credential = await prismaClient.$transaction(async (tx) => {
            const cred = await tx.memberCredential.create({
                data: {
                    organizationId,
                    memberId: enroll.memberId,
                    deviceId: enroll.deviceId,
                    type: 'FINGERPRINT',
                    identifier,
                    deviceUserId: data.deviceUserId ?? null,
                    template: data.template,
                    fingerIndex: enroll.fingerIndex,
                    label: enroll.label,
                    active: true,
                },
                select: PUBLIC_SELECT,
            });
            await tx.credentialEnrollRequest.update({
                where: { id: enrollmentId },
                data: { status: 'COMPLETED', completedAt: new Date(), credentialId: cred.id },
            });
            return cred;
        });
        return credential;
    }

    async findMemberByCredential(organizationId: string, type: CredentialType, value: string) {
        const normalized = value.trim();
        const cred = await prismaClient.memberCredential.findFirst({
            where: { organizationId, type, identifier: normalized, active: true },
            include: { member: { select: { id: true, name: true, memberStatus: true, planExpiresAt: true, accessCode: true } } },
        });
        if (cred) return { memberId: cred.member.id, member: cred.member, credentialId: cred.id };

        if (type === 'PASSWORD') {
            const member = await prismaClient.member.findFirst({
                where: { organizationId, accessCode: normalized.replace(/\D/g, '') },
                select: { id: true, name: true, memberStatus: true, planExpiresAt: true, accessCode: true },
            });
            if (member) return { memberId: member.id, member, credentialId: null };
        }
        return null;
    }

    async buildSyncSnapshot(organizationId: string) {
        const settings = await prismaClient.gymSettings.findUnique({ where: { organizationId } });
        const members = await prismaClient.member.findMany({
            where: { organizationId, memberStatus: { not: 'INACTIVE' } },
            select: {
                id: true,
                name: true,
                memberStatus: true,
                credentials: {
                    where: { active: true, type: { in: ['PASSWORD', 'CARD', 'FINGERPRINT'] } },
                    select: { type: true, identifier: true, fingerIndex: true, label: true, deviceUserId: true, template: true },
                },
                accessCode: true,
            },
        });

        const entries = members.map((m) => {
            const credentials = [...m.credentials];
            if (m.accessCode && !credentials.some((c) => c.type === 'PASSWORD' && c.identifier === m.accessCode)) {
                credentials.push({ type: 'PASSWORD' as const, identifier: m.accessCode, fingerIndex: null, label: null, deviceUserId: null, template: null });
            }
            return {
                memberId: m.id,
                memberName: m.name,
                memberStatus: m.memberStatus,
                credentials: credentials.map((c) => ({
                    type: c.type,
                    value: c.identifier,
                    fingerIndex: c.fingerIndex,
                    label: c.label,
                    deviceUserId: c.deviceUserId,
                    template: c.type === 'FINGERPRINT' ? c.template : undefined,
                })),
            };
        });

        return {
            generatedAt: new Date().toISOString(),
            passbackMinutes: settings?.accessPassbackEnabled ? settings.accessPassbackMinutes : 0,
            blockOnOverdue: settings?.accessBlockOnOverdue ?? true,
            planGraceDays: settings?.planExpiredGraceDays ?? 5,
            entries,
        };
    }
}

export { GymAccessCredentialService };