export const INVITE_TTL_HOURS = 72;

export function frontendUrl(): string {
    return (process.env.FRONTEND_URL?.trim() || 'https://gestaocgs.com').replace(/\/+$/, '');
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Envia o convite. Devolve false em qualquer falha: o cliente continua criado e o convite pode ser reenviado. */
export async function sendInviteEmail(input: {
    to: string;
    name: string;
    organizationName: string;
    token: string;
}): Promise<boolean> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.RESEND_FROM?.trim();
    if (!apiKey || !from) {
        console.error('[invite] RESEND_API_KEY/RESEND_FROM ausentes: convite não enviado.');
        return false;
    }

    const link = `${frontendUrl()}/convite?token=${encodeURIComponent(input.token)}`;
    const html = `
        <div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:520px;margin:0 auto;padding:24px">
            <h2 style="margin:0 0 12px">Bem-vindo ao Sistema CGS</h2>
            <p>Olá, ${escapeHtml(input.name)}.</p>
            <p>O acesso de <strong>${escapeHtml(input.organizationName)}</strong> está pronto. Crie sua senha para entrar.</p>
            <p style="margin:28px 0">
                <a href="${link}" style="background:#1d4ed8;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;display:inline-block">
                    Criar minha senha
                </a>
            </p>
            <p style="font-size:13px;color:#475569">
                Este link vale por ${INVITE_TTL_HOURS} horas e só pode ser usado uma vez.
                Se você não esperava este convite, ignore este e-mail.
            </p>
        </div>`;
    const text = [
        `Olá, ${input.name}.`,
        '',
        `O acesso de ${input.organizationName} ao Sistema CGS está pronto.`,
        `Crie sua senha (o link vale por ${INVITE_TTL_HOURS} horas): ${link}`,
    ].join('\n');

    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from, to: [input.to], subject: 'Seu acesso ao Sistema CGS', html, text }),
            signal: AbortSignal.timeout(15000),
        });
        if (res.ok) return true;
        console.error('[invite] Resend recusou o envio:', res.status, await res.text().catch(() => ''));
    } catch (error) {
        console.error('[invite] Falha ao enviar:', error instanceof Error ? error.message : error);
    }
    return false;
}
