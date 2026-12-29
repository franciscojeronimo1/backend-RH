import { passwordChangeData } from './passwordChange';
import { createHash, randomBytes } from 'crypto';
import { prismaClient } from '../../config/prismaClient';

/** Validade do link de recuperação. */
const TOKEN_TTL_MS = 30 * 60 * 1000;

/** Chave do Resend (https://resend.com). Sem ela, o e-mail não é enviado e o fluxo fica desligado. */
function resendConfig(): { apiKey: string; from: string } | null {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.RESEND_FROM?.trim();
    if (!apiKey || !from) return null;
    return { apiKey, from };
}

function frontendUrl(): string {
    return (process.env.FRONTEND_URL?.trim() || 'https://gestaocgs.com').replace(/\/+$/, '');
}

function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export class PasswordResetService {
    /**
     * Gera um token de uso único e envia o link por e-mail.
     * Sempre responde da mesma forma (não revela se o e-mail existe).
     */
    async requestReset(email: string): Promise<void> {
        const normalized = email.trim().toLowerCase();
        const user = await prismaClient.user.findUnique({
            where: { email: normalized },
            select: { id: true, name: true, email: true },
        });
        if (!user) return;

        const config = resendConfig();
        if (!config) {
            console.error('[password-reset] RESEND_API_KEY/RESEND_FROM ausentes: e-mail de recuperação não enviado.');
            return;
        }

        const token = randomBytes(32).toString('base64url');
        const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

        // Invalida os links anteriores ainda não usados e grava só o hash do novo token
        await prismaClient.$transaction([
            prismaClient.passwordResetToken.deleteMany({
                where: { userId: user.id, usedAt: null },
            }),
            prismaClient.passwordResetToken.create({
                data: { userId: user.id, tokenHash: hashToken(token), expiresAt },
            }),
        ]);

        const link = `${frontendUrl()}/redefinir-senha?token=${encodeURIComponent(token)}`;
        await this.sendEmail(config, user.email, user.name, link);
    }

    /** Confere o token (existe, não foi usado e não expirou), troca a senha e invalida o token. */
    async resetPassword(token: string, newPassword: string): Promise<void> {
        const record = await prismaClient.passwordResetToken.findUnique({
            where: { tokenHash: hashToken(token) },
            select: { id: true, userId: true, expiresAt: true, usedAt: true },
        });

        if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
            throw new Error('Link inválido ou expirado. Solicite um novo link de recuperação.');
        }

        const passwordData = await passwordChangeData(newPassword);

        await prismaClient.$transaction([
            prismaClient.user.update({
                where: { id: record.userId },
                data: passwordData,
            }),
            prismaClient.passwordResetToken.deleteMany({
                where: { userId: record.userId },
            }),
            // Quem definiu a senha por aqui não precisa mais do convite de primeiro acesso
            prismaClient.userInvite.deleteMany({ where: { userId: record.userId } }),
        ]);
    }

    private async sendEmail(
        config: { apiKey: string; from: string },
        to: string,
        name: string,
        link: string
    ): Promise<void> {
        const safeName = escapeHtml(name);
        const html = `
            <div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:520px;margin:0 auto;padding:24px">
                <h2 style="margin:0 0 12px">Recuperação de senha</h2>
                <p>Olá, ${safeName}.</p>
                <p>Recebemos um pedido para redefinir a senha da sua conta no Sistema CGS.</p>
                <p style="margin:28px 0">
                    <a href="${link}" style="background:#1d4ed8;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;display:inline-block">
                        Redefinir senha
                    </a>
                </p>
                <p style="font-size:13px;color:#475569">
                    Este link vale por 30 minutos e só pode ser usado uma vez.
                    Se você não pediu a troca, ignore este e-mail: sua senha continua a mesma.
                </p>
            </div>`;

        const text = [
            `Olá, ${name}.`,
            '',
            'Recebemos um pedido para redefinir a senha da sua conta no Sistema CGS.',
            `Acesse o link para criar uma nova senha (vale por 30 minutos): ${link}`,
            '',
            'Se você não pediu a troca, ignore este e-mail.',
        ].join('\n');

        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${config.apiKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                from: config.from,
                to: [to],
                subject: 'Redefinir sua senha - Sistema CGS',
                html,
                text,
            }),
        });

        if (!res.ok) {
            const body = await res.text().catch(() => '');
            console.error('[password-reset] Resend recusou o envio:', res.status, body);
            throw new Error('Não foi possível enviar o e-mail agora. Tente novamente em instantes.');
        }
    }
}
