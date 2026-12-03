import { Request, Response, NextFunction } from 'express';
import { GymError } from '../../services/gym/GymError';
import { GymAccessDeviceService } from '../../services/gym/access/GymAccessDeviceService';
import { GymAccessCredentialService } from '../../services/gym/access/GymAccessCredentialService';
import { GymAccessValidateService } from '../../services/gym/access/GymAccessValidateService';
import { GymAccessLogService } from '../../services/gym/access/GymAccessLogService';

type GymHandler = (req: Request, res: Response, orgId: string) => Promise<unknown>;
type AgentHandler = (req: Request, res: Response) => Promise<unknown>;

function gym(fn: GymHandler) {
    return async (req: Request, res: Response, next: NextFunction) => {
        const orgId = req.user?.organizationId;
        if (!req.user || !orgId) return res.status(401).json({ error: 'Não autenticado' });
        try {
            return await fn(req, res, orgId);
        } catch (error) {
            if (error instanceof GymError) {
                return res.status(error.status).json({ error: error.message, message: error.message, code: error.code });
            }
            return next(error);
        }
    };
}

function agent(fn: AgentHandler) {
    return async (req: Request, res: Response, next: NextFunction) => {
        if (!req.accessAgent) return res.status(401).json({ error: 'Agente não autenticado' });
        try {
            return await fn(req, res);
        } catch (error) {
            if (error instanceof GymError) {
                return res.status(error.status).json({ error: error.message, code: error.code });
            }
            return next(error);
        }
    };
}

const num = (v: unknown) => (v !== undefined && v !== '' ? parseInt(String(v), 10) || undefined : undefined);

export const gymAccessController = {
    listDevices: gym(async (_req, res, orgId) => res.json({ devices: await new GymAccessDeviceService().list(orgId) })),

    createDevice: gym(async (req, res, orgId) => {
        const result = await new GymAccessDeviceService().create(orgId, req.body);
        return res.status(201).json({ message: 'Equipamento cadastrado', ...result, agentTokenShownOnce: true });
    }),

    updateDevice: gym(async (req, res, orgId) =>
        res.json({
            message: 'Equipamento atualizado',
            device: await new GymAccessDeviceService().update(orgId, String(req.params.deviceId), req.body),
        })
    ),

    rotateDeviceToken: gym(async (req, res, orgId) => {
        const { agentToken } = await new GymAccessDeviceService().rotateToken(orgId, String(req.params.deviceId));
        return res.json({ message: 'Novo token gerado', agentToken, agentTokenShownOnce: true });
    }),

    deleteDevice: gym(async (req, res, orgId) => {
        await new GymAccessDeviceService().remove(orgId, String(req.params.deviceId));
        return res.json({ message: 'Equipamento excluído' });
    }),

    listMemberCredentials: gym(async (req, res, orgId) =>
        res.json(await new GymAccessCredentialService().listForMember(orgId, String(req.params.memberId)))
    ),

    rotateMemberPassword: gym(async (req, res, orgId) =>
        res.json({
            message: 'Nova senha gerada',
            ...(await new GymAccessCredentialService().rotatePassword(orgId, String(req.params.memberId))),
        })
    ),

    setMemberPassword: gym(async (req, res, orgId) =>
        res.json({
            message: 'Senha atualizada',
            ...(await new GymAccessCredentialService().setPassword(orgId, String(req.params.memberId), req.body.accessCode)),
        })
    ),

    upsertMemberCard: gym(async (req, res, orgId) =>
        res.status(201).json({
            message: 'Cartão vinculado',
            credential: await new GymAccessCredentialService().upsertCard(
                orgId,
                String(req.params.memberId),
                req.body.cardNumber,
                req.body.label
            ),
        })
    ),

  setCredentialActive: gym(async (req, res, orgId) =>
    res.json({
      message: req.body.active ? 'Credencial ativada' : 'Credencial desativada',
      credential: await new GymAccessCredentialService().setActive(orgId, String(req.params.credentialId), !!req.body.active),
    })
  ),

    requestFingerprint: gym(async (req, res, orgId) =>
        res.status(201).json({
            message: 'Aguardando leitor. O agente na academia vai concluir o cadastro.',
            enrollment: await new GymAccessCredentialService().requestFingerprintEnroll(orgId, String(req.params.memberId), {
                fingerIndex: req.body.fingerIndex,
                label: req.body.label,
                deviceId: req.body.deviceId,
                requestedById: req.user?.id,
            }),
        })
    ),

    listAccessLogs: gym(async (req, res, orgId) => {
        const result = req.query.result === 'GRANTED' || req.query.result === 'DENIED' ? req.query.result : 'ALL';
        return res.json(
            await new GymAccessLogService().list(orgId, {
                date: typeof req.query.date === 'string' ? req.query.date : undefined,
                result,
                deviceId: typeof req.query.deviceId === 'string' ? req.query.deviceId : undefined,
                page: num(req.query.page),
                limit: num(req.query.limit),
            })
        );
    }),

    // --- Agente local (token do equipamento) ---
    validate: agent(async (req, res) => {
        const { organizationId, deviceId } = req.accessAgent!;
        const result = await new GymAccessValidateService().validate({
            organizationId,
            deviceId,
            credentialType: req.body.credentialType,
            value: String(req.body.value ?? ''),
        });
        return res.json({
            allow: result.allow,
            studentName: result.studentName,
            message: result.message,
            denialCode: result.denialCode,
        });
    }),

    sync: agent(async (req, res) => {
        const { organizationId, deviceId } = req.accessAgent!;
        await new GymAccessDeviceService().heartbeat(organizationId, deviceId);
        const snapshot = await new GymAccessCredentialService().buildSyncSnapshot(organizationId);
        return res.json(snapshot);
    }),

    heartbeat: agent(async (req, res) => {
        const { organizationId, deviceId } = req.accessAgent!;
        await new GymAccessDeviceService().heartbeat(organizationId, deviceId);
        return res.json({ ok: true, at: new Date().toISOString() });
    }),

    pendingEnrollments: agent(async (req, res) => {
        const { organizationId, deviceId } = req.accessAgent!;
        await new GymAccessDeviceService().heartbeat(organizationId, deviceId);
        const enrollments = await new GymAccessCredentialService().listPendingEnrollments(organizationId, deviceId);
        return res.json({ enrollments });
    }),

    completeEnrollment: agent(async (req, res) => {
        const { organizationId } = req.accessAgent!;
        const credential = await new GymAccessCredentialService().completeEnrollment(
            organizationId,
            String(req.params.enrollmentId),
            { template: req.body.template, deviceUserId: req.body.deviceUserId, identifier: req.body.identifier }
        );
        return res.json({ message: 'Digital cadastrada', credential });
    }),
};