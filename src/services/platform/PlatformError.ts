/** Erro esperado do painel, com status HTTP e mensagem segura para mostrar na tela. */
export class PlatformError extends Error {
    constructor(
        message: string,
        public readonly status = 400
    ) {
        super(message);
        this.name = 'PlatformError';
    }
}
