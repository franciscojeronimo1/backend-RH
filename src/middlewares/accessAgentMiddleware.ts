import { NextFunction, Request, Response } from 'express';
import { GymAccessDeviceService } from '../services/gym/access/GymAccessDeviceService';
import { GymError } from '../services/gym/GymError';

/** Autentica o agente local pelo header Authorization: Bearer <agentToken>. */
export async function accessAgentMiddleware(req: Request, res: Response, next: NextFunction) {
    const header = String(req.headers.authorization ?? '').trim();
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const token = match?.[1]?.trim();
    if (!token) {
        return res.status(401).json({ error: 'Token do agente obrigatório' });
    }
    try {
        const device = await new GymAccessDeviceService().resolveByToken(token);
        req.accessAgent = { organizationId: device.organizationId, deviceId: device.id, device };
        return next();
    } catch (error) {
        if (error instanceof GymError) {
            return res.status(error.status).json({ error: error.message, code: error.code });
        }
        return next(error);
    }
}

declare global {
    namespace Express {
        interface Request {
            accessAgent?: {
                organizationId: string;
                deviceId: string;
                device: { id: string; name: string; organizationId: string };
            };
        }
    }
}