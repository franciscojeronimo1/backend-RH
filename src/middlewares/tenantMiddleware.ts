import { Request, Response, NextFunction } from 'express';
import { prismaClient } from '../config/prismaClient';
import { isSessionCurrent } from '../utils/generateToken';
import { ORGANIZATION_DISABLED_MESSAGE, recordAccess } from '../services/organization/organizationAccess';

/**
 * Middleware para garantir que o usuário tenha uma organização
 * e adicionar organizationId ao request
 */
export const tenantMiddleware = async (
    req: Request,
    res: Response,
    next: NextFunction
) => {
    try {
        if (!req.user) {
            return res.status(401).json({ error: 'Usuário não autenticado' });
        }

        // Buscar usuário com organização
        const user = await prismaClient.user.findUnique({
            where: { id: req.user.id },
            select: {
                id: true,
                email: true,
                role: true,
                sessionVersion: true,
                organizationId: true,
                organization: { select: { businessType: true, billingExempt: true, disabledAt: true, lastAccessAt: true } },
            },
        });

        if (!user) {
            return res.status(404).json({ error: 'Usuário não encontrado' });
        }

        if (user.organization?.disabledAt) {
            return res.status(401).json({ error: ORGANIZATION_DISABLED_MESSAGE, code: 'ORGANIZATION_DISABLED' });
        }

        // A senha mudou depois que este token foi emitido
        if (!isSessionCurrent(req.user.ver, user.sessionVersion)) {
            return res.status(401).json({
                error: 'Sessão encerrada. Faça login novamente.',
                code: 'SESSION_REVOKED',
            });
        }

        if (!user.organizationId) {
            return res.status(400).json({ 
                error: 'Usuário não está vinculado a uma organização. Crie ou entre em uma organização primeiro.' 
            });
        }

        await recordAccess(user.organizationId, user.organization?.lastAccessAt ?? null);

        // Adicionar organizationId ao request
        req.user.organizationId = user.organizationId;
        // O papel vem do banco a cada requisição: mudanças valem na hora, sem esperar o token expirar
        req.user.role = user.role;
        req.user.email = user.email;
        req.user.businessType = user.organization?.businessType ?? 'STANDARD';
        req.user.billingExempt = user.organization?.billingExempt ?? false;

        return next();
    } catch (error) {
        return res.status(500).json({ error: 'Erro ao verificar organização' });
    }
};


