import { createHash, randomBytes } from 'crypto';

/** Gera token do agente (exibir uma vez) e hash para persistir. */
export function generateAgentToken(): { token: string; hash: string } {
    const token = `agt_${randomBytes(24).toString('base64url')}`;
    return { token, hash: hashAgentToken(token) };
}

export function hashAgentToken(token: string): string {
    return createHash('sha256').update(token.trim()).digest('hex');
}