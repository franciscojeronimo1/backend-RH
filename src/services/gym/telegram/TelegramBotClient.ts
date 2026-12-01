/**
 * Cliente mínimo da Telegram Bot API (sendMessage + setWebhook).
 * Sem SDK: um fetch basta pro volume de alertas da academia.
 */

export type TelegramSendResult = { ok: true; messageId: number } | { ok: false; description: string };

function botToken(): string | null {
    const t = process.env.TELEGRAM_BOT_TOKEN?.trim();
    return t || null;
}

export function isTelegramConfigured(): boolean {
    return !!botToken();
}

export function telegramBotUsername(): string | null {
    const u = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '');
    return u || null;
}

async function api<T>(method: string, body?: Record<string, unknown>): Promise<T> {
    const token = botToken();
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN não configurado');
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
    if (!data.ok) {
        throw new Error(data.description ?? `Telegram ${method} falhou`);
    }
    return data.result as T;
}

export async function sendTelegramMessage(chatId: string, text: string): Promise<TelegramSendResult> {
    try {
        const result = await api<{ message_id: number }>('sendMessage', {
            chat_id: chatId,
            text,
            disable_web_page_preview: true,
        });
        return { ok: true, messageId: result.message_id };
    } catch (e) {
        return { ok: false, description: e instanceof Error ? e.message : 'erro ao enviar' };
    }
}

/** Registra o webhook público (chamar no boot se TELEGRAM_WEBHOOK_URL estiver setada). */
export async function ensureTelegramWebhook(): Promise<void> {
    const url = process.env.TELEGRAM_WEBHOOK_URL?.trim();
    if (!url || !botToken()) return;
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    await api('setWebhook', {
        url,
        ...(secret ? { secret_token: secret } : {}),
        allowed_updates: ['message'],
        drop_pending_updates: false,
    });
    console.log(`[telegram] Webhook configurado: ${url}`);
}
