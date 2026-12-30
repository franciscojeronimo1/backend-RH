import bcrypt from 'bcrypt';
import { prismaClient } from '../../config/prismaClient';
import type { Prisma } from '../../../generated/prisma/client';
import { CLIENTS_PAGE_SIZE, confirmsName, escapeLike, hasLiveStripeSubscription, type ListClientsQuery } from './clientRules';
import { auditData, type PlatformActor } from './audit';
import { sendInviteEmail } from './inviteEmail';
import { newInvite } from './InviteService';
import { PlatformAuthService, normalizeEmail } from './PlatformAuthService';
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
    disabledAt: true,
    lastAccessAt: true,
    subscription: { select: { plan: true, status: true, stripeSubscriptionId: true } },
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
    disabledAt: Date | null;
    lastAccessAt: Date | null;
    subscription: { plan: string; status: string; stripeSubscriptionId: string | null } | null;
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
        disabledAt: org.disabledAt,
        lastAccessAt: org.lastAccessAt,
        hasLiveStripe: hasLiveStripeSubscription(org.subscription),
        usersCount: org._count.users,
        owner: owner ? { name: owner.name, email: owner.email } : null,
        accessStatus: inviteStatus(owner?.invite ?? null),
        inviteExpiresAt: owner?.invite?.expiresAt ?? null,
    };
}

const STRIPE_BLOCK = 'Este cliente ainda tem uma assinatura no Stripe. Cancele a assinatura antes de excluir.';

function deletionBlock(org: ClientRow): string | null {
    if (!org.disabledAt) return 'Desative o cliente antes de excluir.';
    return hasLiveStripeSubscription(org.subscription) ? STRIPE_BLOCK : null;
}

export class PlatformClientService {
    async list(query: ListClientsQuery = {}) {
        const orderBy = [{ createdAt: 'desc' as const }, { id: 'asc' as const }];
        // Sem parâmetros, mantém a resposta antiga enquanto o front novo não é publicado.
        if (query.page === undefined) {
            const orgs = await prismaClient.organization.findMany({ select: clientSelect, orderBy });
            return { clients: orgs.map(toClient) };
        }

        const active: Prisma.OrganizationWhereInput = { disabledAt: null };
        const disabled: Prisma.OrganizationWhereInput = { disabledAt: { not: null } };
        const where: Prisma.OrganizationWhereInput = { ...(query.status === 'disabled' ? disabled : active) };
        if (query.search) {
            const match = { contains: escapeLike(query.search), mode: 'insensitive' as const };
            where.OR = [{ name: match }, { users: { some: { role: 'ADMIN', OR: [{ name: match }, { email: match }] } } }];
        }

        const [total, activeCount, disabledCount, pendingCount] = await Promise.all([
            prismaClient.organization.count({ where }),
            prismaClient.organization.count({ where: active }),
            prismaClient.organization.count({ where: disabled }),
            prismaClient.organization.count({ where: { ...active, users: { some: { invite: { isNot: null } } } } }),
        ]);
        const totalPages = Math.max(1, Math.ceil(total / CLIENTS_PAGE_SIZE));
        // Se o último item da página sumiu, volta para a página anterior.
        const page = Math.min(query.page, totalPages);
        const orgs = await prismaClient.organization.findMany({
            where,
            select: clientSelect,
            orderBy,
            skip: (page - 1) * CLIENTS_PAGE_SIZE,
            take: CLIENTS_PAGE_SIZE,
        });
        return {
            clients: orgs.map(toClient),
            pagination: { page, totalPages, total, pageSize: CLIENTS_PAGE_SIZE },
            summary: { active: activeCount, disabled: disabledCount, pending: pendingCount },
        };
    }

    async setDisabled(actor: PlatformActor, id: string, disable: boolean) {
        const org = await this.find(id);
        await prismaClient.$transaction(async (tx) => {
            const { count } = await tx.organization.updateMany({
                where: { id, disabledAt: disable ? null : { not: null } },
                data: { disabledAt: disable ? new Date() : null },
            });
            if (count !== 1) {
                throw new PlatformError(disable ? 'Este cliente já está desativado.' : 'Este cliente já está ativo.', 409);
            }
            if (disable) {
                // Derruba as sessões abertas; ao reativar, todos entram de novo.
                await tx.user.updateMany({ where: { organizationId: id }, data: { sessionVersion: { increment: 1 } } });
            }
            await tx.platformAuditLog.create({
                data: auditData(actor, disable ? 'CLIENT_DISABLED' : 'CLIENT_ENABLED', {
                    organizationId: id,
                    organizationName: org.name,
                }),
            });
        });
        return { client: await this.get(id) };
    }

    /** Mostra o que será apagado junto com a empresa. */
    async deletionPreview(id: string) {
        const org = await this.find(id);
        const { _count: c } = await prismaClient.organization.findUniqueOrThrow({
            where: { id },
            select: {
                _count: {
                    select: {
                        users: true, members: true, payments: true, gymExpenses: true, accessEvents: true,
                        clients: true, booklets: true, products: true, stockEntries: true, stockExits: true,
                    },
                },
            },
        });
        const items = [
            { label: 'Usuários', count: c.users },
            { label: 'Alunos', count: c.members },
            { label: 'Pagamentos', count: c.payments },
            { label: 'Despesas', count: c.gymExpenses },
            { label: 'Registros de acesso', count: c.accessEvents },
            { label: 'Clientes', count: c.clients },
            { label: 'Carnês', count: c.booklets },
            { label: 'Produtos', count: c.products },
            { label: 'Movimentações de estoque', count: c.stockEntries + c.stockExits },
        ].filter((item) => item.count > 0);
        return { items, blockedReason: deletionBlock(org) };
    }

    async remove(actor: PlatformActor, id: string, input: { confirmName: string; code: string }) {
        const org = await this.find(id);
        const blocked = deletionBlock(org);
        if (blocked) throw new PlatformError(blocked, 409);
        if (!confirmsName(input.confirmName, org.name)) throw new PlatformError('O nome digitado não confere.');
        await new PlatformAuthService().confirmAction(actor.id, input.code);

        await prismaClient.$transaction(
            async (tx) => {
                // Trava a linha para ninguém reativar a empresa durante a exclusão.
                const rows = await tx.$queryRaw<{ id: string }[]>`
                    SELECT id FROM "Organization" WHERE id = ${id} AND "disabledAt" IS NOT NULL FOR UPDATE`;
                if (rows.length === 0) throw new PlatformError('O cliente mudou. Atualize a lista e tente de novo.', 409);
                const sub = await tx.subscription.findUnique({ where: { organizationId: id } });
                if (hasLiveStripeSubscription(sub)) throw new PlatformError(STRIPE_BLOCK, 409);

                await tx.organization.delete({ where: { id } });
                await tx.platformAuditLog.create({
                    data: auditData(actor, 'CLIENT_DELETED', {
                        organizationId: id,
                        organizationName: org.name,
                        detail: org.users[0]?.email,
                    }),
                });
            },
            { timeout: 30000 }
        );
        return { message: 'Cliente excluído.' };
    }

    private async find(id: string) {
        const org = await prismaClient.organization.findUnique({ where: { id }, select: clientSelect });
        if (!org) throw new PlatformError('Cliente não encontrado.', 404);
        return org;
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
            where: { user: { organizationId, organization: { disabledAt: null } } },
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
