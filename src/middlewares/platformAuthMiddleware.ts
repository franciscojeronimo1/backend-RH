import type { NextFunction, Request, Response } from 'express';
import { PlatformAuthService } from '../services/platform/PlatformAuthService';

export type PlatformAdminSession = { id: string; name: string; email: string };

/** Exige sessão do painel do dono e revalida a conta no banco em toda requisição. */
export async function platformAuthMiddleware(req: Request, res: Response, next: NextFunction) {
    const match = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '');
    try {
        const admin = match?.[1] ? await new PlatformAuthService().authenticate(match[1]) : null;
        if (!admin) {
            res.status(401).json({ error: 'Sessão inválida', message: 'Sua sessão expirou. Entre novamente.' });
            return;
        }
        res.locals.platformAdmin = admin;
        next();
    } catch (error) {
        console.error('[platform] Falha ao validar sessão:', error instanceof Error ? error.message : error);
        res.status(503).json({ error: 'Indisponível', message: 'Serviço indisponível. Tente novamente em instantes.' });
    }
}

export function platformAdminOf(res: Response): PlatformAdminSession {
    return res.locals.platformAdmin as PlatformAdminSession;
}
