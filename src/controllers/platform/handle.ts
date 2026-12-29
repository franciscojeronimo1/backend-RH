import type { Request, RequestHandler, Response } from 'express';
import { PlatformError } from '../../services/platform/PlatformError';

/** Responde erros esperados com a mensagem certa e esconde detalhes internos. */
export function handle(fn: (req: Request, res: Response) => Promise<unknown>, status = 200): RequestHandler {
    return async (req, res) => {
        try {
            res.status(status).json(await fn(req, res));
        } catch (error) {
            if (error instanceof PlatformError) {
                res.status(error.status).json({ error: error.message, message: error.message });
                return;
            }
            console.error('[platform] Erro inesperado:', error instanceof Error ? error.message : error);
            res.status(500).json({
                error: 'Erro interno do servidor',
                message: 'Não foi possível concluir agora. Tente novamente em instantes.',
            });
        }
    };
}
