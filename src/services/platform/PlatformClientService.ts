import bcrypt from 'bcrypt';
import { prismaClient } from '../../config/prismaClient';
import { auditData, type PlatformActor } from './audit';
import { sendInviteEmail } from './inviteEmail';
import { newInvite } from './InviteService';
import { normalizeEmail } from './PlatformAuthService';
import { newOneTimeToken } from './platformCrypto';
import { PlatformError } from './PlatformError';

const RESEND_COOLDOWN_MS = 60 * 1000;

export interface CreateClientInput {
    organizationName: string;
    ownerName: string;
    ownerEmail: string;
    businessType: 'GYM' | 'STANDARD';
    billing: 'MANUAL' | 'STRIPE';
}

export type InviteStatus = 'ACTIVE' | 'PENDING' | 'EXPIRED' | 'NOT_SENT';

export function inviteStatus(invite: { expiresAt: Date; sentAt: Date | null } | null, now = Date.now()): InviteStatus {
    if (!invite) return 'ACTIVE';
    if (!invite.sentAt) return 'NOT_SENT';
    return invite.expiresAt.getTime() < now ? 'EXPIRED' : 'PENDING';
}

const clientSelect = {
    id: true,
    name: true,
    businessType: true,
    billingExempt: true,
    createdAt: true,
    subscription: { select: { plan: true, status: true } },
    _count: { select: { users: true } },
    users: {
        where: { role: 'ADMIN' as const },
        orderBy: { createdAt: 'asc' as const },
        take: 1,
        select: { id: true, name: true, email: true, invite: { select: { expiresAt: true, sentAt: true } } },
    },
};

type ClientRow = {
    id: string;
    name: string;
    businessType: 'GYM' | 'STANDARD';
    billingExempt: boolean;
    createdAt: Date;
    subscription: { plan: string; status: string } | null;
    _count: { users: number };
    users: { id: string; name: string; email: string; invite: { expiresAt: Date; sentAt: Date | null } | null }[];
};

function toClient(org: ClientRow) {
    const owner = org.users[0] ?? null;
    return {
        id: org.id,
        name: org.name,
        businessType: org.businessType,
        billing: org.billingExempt ? 'MANUAL' : 'STRIPE',
        plan: org.subscription?.plan ?? 'FREE',
        subscriptionStatus: org.subscription?.status ?? null,
        createdAt: org.createdAt,
        usersCount: org._count.users,
        owner: owner ? { name: owner.name, email: owner.email } : null,
        accessStatus: inviteStatus(owner?.invite ?? null),
        inviteExpiresAt: owner?.invite?.expiresAt ?? null,
    };
}

export class PlatformClientService {
    async list() {
        const orgs = await prismaClient.organization.findMany({ select: clientSelect, orderBy: { createdAt: 'desc' } });
        return orgs.map(toClient);
    }

    async create(actor: PlatformActor, input: CreateClientInput) {
        if (input.businessType === 'GYM' && input.billing !== 'MANUAL') {
            throw new PlatformError('Academias usam cobrança manual: o painel da academia não tem tela de pagamento.');
        }

        const email = normalizeEmail(input.ownerEmail);
        // SQL direto: a busca "insensitive" do Prisma trata "_" e "%" como curingas.
        const taken = await prismaClient.$queryRaw<{ id: string }[]>`
            SELECT id FROM "User" WHERE lower(email) = ${email} LIMIT 1`;
        if (taken.length > 0) throw new PlatformError('Este e-mail já está em uso por outra conta.', 409);

        // Senha aleatória que ninguém conhece: o acesso só abre depois do convite.
        const unusablePassword = await bcrypt.hash(newOneTimeToken(), 10);
        const invite = newInvite();

        const created = await prismaClient
            .$transaction(async (tx) => {
                const org = await tx.organization.create({
                    data: {
                        name: input.organizationName,
                        email,
                        businessType: input.businessType,
                        billingExempt: input.billing === 'MANUAL',
                        subscription: { create: { plan: 'FREE', status: 'ACTIVE' } },
                    },
                });
                const user = await tx.user.create({
                    data: {
                        name: input.ownerName,
                        email,
                        password: unusablePassword,
                        role: 'ADMIN',
                        organizationId: org.id,
                        invite: { create: invite.data },
                    },
                });
                await tx.platformAuditLog.create({
                    data: auditData(actor, 'CLIENT_CREATED', {
                        organizationId: org.id,
                        organizationName: org.name,
                        detail: `${email} · ${input.businessType === 'GYM' ? 'Academia' : 'Padrão'} · ${input.billing === 'MANUAL' ? 'Cobrança manual' : 'Stripe'}`,
                    }),
                });
                return { org, user };
            })
            .catch((error: { code?: string }) => {
                if (error?.code === 'P2002') throw new PlatformError('Este e-mail já está em uso por outra conta.', 409);
                throw error;
            });

        const emailSent = await this.deliver(actor, created.org, created.user, invite);
        return { client: await this.get(created.org.id), emailSent };
    }

    async resendInvite(actor: PlatformActor, organizationId: string) {
        const pending = await prismaClient.userInvite.findFirst({
            where: { user: { organizationId } },
            include: { user: { include: { organization: { select: { id: true, name: true } } } } },
        });
        if (!pending) throw new PlatformError('Este cliente não tem convite pendente.', 409);
        if (pending.sentAt && Date.now() - pending.sentAt.getTime() < RESEND_COOLDOWN_MS) {
            throw new PlatformError('Aguarde um minuto antes de reenviar o convite.', 429);
        }

        const invite = newInvite();
        const { organization, ...user } = pending.user;
        await prismaClient.$transaction(async (tx) => {
            const { count } = await tx.userInvite.updateMany({
                where: { id: pending.id, tokenHash: pending.tokenHash },
                data: invite.data,
            });
            if (count !== 1) throw new PlatformError('O convite mudou. Atualize a lista e tente de novo.', 409);
            await tx.platformAuditLog.create({
                data: auditData(actor, 'INVITE_RESENT', {
                    organizationId: organization.id,
                    organizationName: organization.name,
                    detail: user.email,
                }),
            });
        });

        const emailSent = await this.deliver(actor, organization, user, invite);
        return { client: await this.get(organizationId), emailSent };
    }

    async audit() {
        return prismaClient.platformAuditLog.findMany({
            orderBy: { createdAt: 'desc' },
            take: 100,
            select: { id: true, adminEmail: true, action: true, organizationName: true, detail: true, createdAt: true },
        });
    }

    private async get(id: string) {
        return toClient(await prismaClient.organization.findUniqueOrThrow({ where: { id }, select: clientSelect }));
    }

    private async deliver(
        actor: PlatformActor,
        org: { id: string; name: string },
        user: { name: string; email: string },
        invite: ReturnType<typeof newInvite>
    ): Promise<boolean> {
        const sent = await sendInviteEmail({ to: user.email, name: user.name, organizationName: org.name, token: invite.token });
        if (sent) {
            await prismaClient.userInvite.updateMany({
                where: { tokenHash: invite.data.tokenHash },
                data: { sentAt: new Date() },
            });
        } else {
            await prismaClient.platformAuditLog.create({
                data: auditData(actor, 'INVITE_EMAIL_FAILED', {
                    organizationId: org.id,
                    organizationName: org.name,
                    detail: user.email,
                }),
            });
        }
        return sent;
    }
}
