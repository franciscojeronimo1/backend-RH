import { passwordChangeData } from '../auth/passwordChange';
import { prismaClient } from '../../config/prismaClient';
import { ORGANIZATION_DISABLED_MESSAGE } from '../organization/organizationAccess';
import { auditData } from './audit';
import { INVITE_TTL_HOURS } from './inviteEmail';
import { hashToken, newOneTimeToken } from './platformCrypto';
import { PlatformError } from './PlatformError';

export function newInvite() {
    const token = newOneTimeToken();
    const data = {
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + INVITE_TTL_HOURS * 60 * 60 * 1000),
        sentAt: null,
        createdAt: new Date(),
    };
    return { token, data };
}

const invalidInvite = () => new PlatformError('Convite inválido ou expirado. Peça um novo convite ao suporte.');

export class InviteService {
    private async find(token: string) {
        const invite = await prismaClient.userInvite.findUnique({
            where: { tokenHash: hashToken(token) },
            include: {
                user: { select: { id: true, name: true, email: true, organization: { select: { id: true, name: true, disabledAt: true } } } },
            },
        });
        if (!invite || invite.expiresAt.getTime() < Date.now()) throw invalidInvite();
        if (invite.user.organization.disabledAt) throw new PlatformError(ORGANIZATION_DISABLED_MESSAGE, 403);
        return invite;
    }

    async check(token: string) {
        const { user } = await this.find(token);
        return { name: user.name, email: user.email, organizationName: user.organization.name };
    }

    async accept(token: string, password: string) {
        const invite = await this.find(token);
        const { user } = invite;
        const passwordData = await passwordChangeData(password);

        await prismaClient.$transaction(async (tx) => {
            // Apagar primeiro garante uso único, mesmo com dois envios ao mesmo tempo.
            const { count } = await tx.userInvite.deleteMany({
                where: { id: invite.id, tokenHash: invite.tokenHash, expiresAt: { gt: new Date() } },
            });
            if (count !== 1) throw invalidInvite();
            await tx.user.update({ where: { id: user.id }, data: passwordData });
            await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
            await tx.platformAuditLog.create({
                data: auditData({ id: 'client', email: user.email }, 'INVITE_ACCEPTED', {
                    organizationId: user.organization.id,
                    organizationName: user.organization.name,
                }),
            });
        });
    }
}
