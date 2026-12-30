import bcrypt from 'bcrypt';
import { renderSVG } from 'uqr';
import { prismaClient } from '../../config/prismaClient';
import { auditData } from './audit';
import { PlatformError } from './PlatformError';
import {
    PLATFORM_SESSION_SECONDS,
    hashToken,
    newOneTimeToken,
    newTotpSecret,
    openTotpSecret,
    sealTotpSecret,
    signPlatformSession,
    totpUri,
    verifyPlatformSession,
    verifyTotp,
} from './platformCrypto';

const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;
export const SETUP_TTL_MS = 60 * 60 * 1000;
const BCRYPT_ROUNDS = 12;

let dummyHash: Promise<string> | null = null;

const invalidLogin = () => new PlatformError('E-mail, senha ou código inválidos.', 401);
const locked = () => new PlatformError('Acesso bloqueado por excesso de tentativas. Tente novamente em 15 minutos.', 429);
const invalidSetup = () => new PlatformError('Link de ativação inválido ou expirado. Gere outro pelo terminal.', 400);

export function normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
}

function session(admin: { id: string; name: string; email: string; sessionVersion: number }) {
    return {
        token: signPlatformSession(admin.id, admin.sessionVersion),
        expiresAt: new Date(Date.now() + PLATFORM_SESSION_SECONDS * 1000).toISOString(),
        admin: { name: admin.name, email: admin.email },
    };
}

export class PlatformAuthService {
    /** Usado só pelo script de terminal. Não existe rota HTTP para isto. */
    async createSetupLink(input: { email: string; name?: string; reset?: boolean }): Promise<string> {
        const email = normalizeEmail(input.email);
        const existing = await prismaClient.platformAdmin.findUnique({ where: { email } });

        if (existing && !input.reset) {
            throw new PlatformError('Este e-mail já tem acesso. Use --reset para gerar um novo link de ativação.');
        }
        if (!existing && input.reset) throw new PlatformError('Nenhum acesso encontrado com este e-mail.');
        if (!existing && !input.name?.trim()) throw new PlatformError('Informe o nome com --name.');

        const token = newOneTimeToken();
        const setup = {
            setupTokenHash: hashToken(token),
            setupExpiresAt: new Date(Date.now() + SETUP_TTL_MS),
            passwordHash: null,
            totpSecret: null,
            totpLastStep: null,
            failedAttempts: 0,
            lockedUntil: null,
            active: true,
        };

        await prismaClient.$transaction(async (tx) => {
            const admin = existing
                ? await tx.platformAdmin.update({
                      where: { id: existing.id },
                      data: { ...setup, sessionVersion: { increment: 1 } },
                  })
                : await tx.platformAdmin.create({ data: { ...setup, email, name: input.name!.trim() } });
            await tx.platformAuditLog.create({
                data: auditData(admin, 'ADMIN_SETUP_LINK', { detail: existing ? 'Redefinição pelo terminal' : 'Criação pelo terminal' }),
            });
        });
        return token;
    }

    private async findSetup(token: string) {
        const admin = await prismaClient.platformAdmin.findUnique({ where: { setupTokenHash: hashToken(token) } });
        if (!admin || !admin.active || !admin.setupExpiresAt || admin.setupExpiresAt.getTime() < Date.now()) {
            throw invalidSetup();
        }
        return admin;
    }

    /** Mostra o segredo do autenticador. Recarregar a página mantém o mesmo segredo. */
    async startSetup(token: string) {
        let admin = await this.findSetup(token);
        if (!admin.totpSecret) {
            await prismaClient.platformAdmin.updateMany({
                where: { id: admin.id, setupTokenHash: admin.setupTokenHash, totpSecret: null },
                data: { totpSecret: sealTotpSecret(newTotpSecret()) },
            });
            admin = await this.findSetup(token);
        }
        if (!admin.totpSecret) throw invalidSetup();
        const secret = openTotpSecret(admin.totpSecret);
        const otpauthUri = totpUri(secret, admin.email);
        // Gerado aqui mesmo: o segredo nunca passa por um serviço externo de QR code.
        const svg = renderSVG(otpauthUri, { border: 2 });
        const qrCode = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
        return { name: admin.name, email: admin.email, secret, otpauthUri, qrCode };
    }

    async finishSetup(token: string, password: string, code: string) {
        const admin = await this.findSetup(token);
        if (!admin.totpSecret) throw invalidSetup();

        const step = verifyTotp(openTotpSecret(admin.totpSecret), code, null);
        if (step === null) throw new PlatformError('Código inválido. Confira o aplicativo autenticador.');

        const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
        const updated = await prismaClient.$transaction(async (tx) => {
            const { count } = await tx.platformAdmin.updateMany({
                where: { id: admin.id, setupTokenHash: admin.setupTokenHash },
                data: {
                    passwordHash,
                    totpLastStep: step,
                    setupTokenHash: null,
                    setupExpiresAt: null,
                    lastLoginAt: new Date(),
                    sessionVersion: { increment: 1 },
                },
            });
            if (count !== 1) throw invalidSetup();
            await tx.platformAuditLog.create({ data: auditData(admin, 'ADMIN_ACTIVATED') });
            return tx.platformAdmin.findUniqueOrThrow({ where: { id: admin.id } });
        });
        return session(updated);
    }

    async login(email: string, password: string, code: string) {
        const admin = await prismaClient.platformAdmin.findUnique({ where: { email: normalizeEmail(email) } });

        if (!admin || !admin.active || !admin.passwordHash || !admin.totpSecret) {
            dummyHash ??= bcrypt.hash(newOneTimeToken(), BCRYPT_ROUNDS);
            await bcrypt.compare(password, await dummyHash);
            throw invalidLogin();
        }

        const ok = await this.checkSecondFactor({ ...admin, totpSecret: admin.totpSecret }, code, {
            passwordCheck: () => bcrypt.compare(password, admin.passwordHash!),
            data: { lastLoginAt: new Date() },
        });
        if (!ok) throw invalidLogin();
        await prismaClient.platformAuditLog.create({ data: auditData(admin, 'LOGIN') });
        return session(admin);
    }

    /** Pede um código novo antes de uma ação irreversível. Erros contam para o mesmo bloqueio do login. */
    async confirmAction(adminId: string, code: string): Promise<void> {
        const admin = await prismaClient.platformAdmin.findUnique({ where: { id: adminId } });
        if (!admin || !admin.active || !admin.totpSecret) throw new PlatformError('Sua sessão expirou. Entre novamente.', 401);
        const ok = await this.checkSecondFactor({ ...admin, totpSecret: admin.totpSecret }, code, { data: {} });
        // 400: um 401 faria o painel encerrar a sessão.
        if (!ok) throw new PlatformError('Código inválido ou já usado. Aguarde o próximo código do autenticador.');
    }

    private async checkSecondFactor(
        admin: {
            id: string;
            email: string;
            totpSecret: string;
            totpLastStep: number | null;
            sessionVersion: number;
            failedAttempts: number;
            lockedUntil: Date | null;
            updatedAt: Date;
        },
        code: string,
        options: { passwordCheck?: () => Promise<boolean>; data: { lastLoginAt?: Date } }
    ): Promise<boolean> {
        const now = new Date();
        if (admin.lockedUntil && admin.lockedUntil > now) throw locked();
        if (admin.lockedUntil) {
            await prismaClient.platformAdmin.updateMany({
                where: { id: admin.id, lockedUntil: { lte: now } },
                data: { lockedUntil: null, failedAttempts: 0 },
            });
        } else if (admin.failedAttempts >= MAX_ATTEMPTS && now.getTime() - admin.updatedAt.getTime() > LOCK_MS) {
            // Uma tentativa interrompida no meio não pode deixar a conta presa para sempre.
            await prismaClient.platformAdmin.updateMany({
                where: { id: admin.id, updatedAt: admin.updatedAt },
                data: { failedAttempts: 0 },
            });
        }

        let secret: string;
        try {
            secret = openTotpSecret(admin.totpSecret);
        } catch {
            console.error('[platform] Não foi possível ler o segredo 2FA. O segredo do servidor mudou? Use platform:admin --reset.');
            throw new PlatformError('Não foi possível validar o acesso neste servidor.', 503);
        }

        // Reserva a tentativa antes de conferir, para que pedidos simultâneos não passem do limite.
        const reserved = await prismaClient.platformAdmin.updateMany({
            where: { id: admin.id, lockedUntil: null, failedAttempts: { lt: MAX_ATTEMPTS } },
            data: { failedAttempts: { increment: 1 } },
        });
        if (reserved.count !== 1) throw locked();

        const passwordOk = options.passwordCheck ? await options.passwordCheck() : true;
        const step = passwordOk ? verifyTotp(secret, code, admin.totpLastStep) : null;

        if (step !== null) {
            // Grava o intervalo usado de forma atômica: o mesmo código não entra duas vezes.
            const { count } = await prismaClient.platformAdmin.updateMany({
                where: {
                    id: admin.id,
                    active: true,
                    sessionVersion: admin.sessionVersion,
                    OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }],
                },
                data: { ...options.data, totpLastStep: step, failedAttempts: 0, lockedUntil: null },
            });
            if (count === 1) return true;
        }

        const lock = await prismaClient.platformAdmin.updateMany({
            where: { id: admin.id, lockedUntil: null, failedAttempts: { gte: MAX_ATTEMPTS } },
            data: { lockedUntil: new Date(Date.now() + LOCK_MS) },
        });
        if (lock.count === 1) {
            await prismaClient.platformAuditLog.create({ data: auditData(admin, 'LOGIN_LOCKED') });
            throw locked();
        }
        return false;
    }

    /** Confere no banco, a cada requisição, se a conta segue ativa e a sessão não foi revogada. */
    async authenticate(token: string) {
        const payload = verifyPlatformSession(token);
        if (!payload) return null;
        const admin = await prismaClient.platformAdmin.findUnique({ where: { id: payload.adminId } });
        if (!admin || !admin.active || !admin.passwordHash || !admin.totpSecret) return null;
        if (admin.sessionVersion !== payload.version) return null;
        return { id: admin.id, name: admin.name, email: admin.email };
    }

    /** Encerra todas as sessões abertas desta conta. */
    async logout(actor: { id: string; email: string }) {
        await prismaClient.$transaction([
            prismaClient.platformAdmin.update({ where: { id: actor.id }, data: { sessionVersion: { increment: 1 } } }),
            prismaClient.platformAuditLog.create({ data: auditData(actor, 'LOGOUT') }),
        ]);
    }
}
