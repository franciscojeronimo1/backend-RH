import bcrypt from 'bcrypt';

/**
 * Único ponto para trocar a senha de um usuário existente.
 * Aumentar `sessionVersion` encerra todas as sessões abertas antes da troca.
 */
export async function passwordChangeData(newPassword: string) {
    return {
        password: await bcrypt.hash(newPassword, 10),
        sessionVersion: { increment: 1 },
    };
}

/** Erro esperado ao trocar a própria senha. Usa 400: um 401 faria o front deslogar o usuário. */
export class PasswordChangeError extends Error {
    constructor(message: string, public readonly status = 400) {
        super(message);
        this.name = 'PasswordChangeError';
    }
}
