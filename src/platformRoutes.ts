import { Router } from 'express';
import { handle } from './controllers/platform/handle';
import { platformAdminOf, platformAuthMiddleware } from './middlewares/platformAuthMiddleware';
import { platformAuthLimiter } from './middlewares/rateLimiter';
import { validateSchema } from './middlewares/validateSchema';
import {
    createPlatformClientSchema,
    deletePlatformClientSchema,
    listPlatformClientsSchema,
    platformLoginSchema,
    platformSetupFinishSchema,
    platformSetupStartSchema,
} from './schemas/platformSchema';
import { PlatformAuthService } from './services/platform/PlatformAuthService';
import { PlatformError } from './services/platform/PlatformError';
import { PlatformClientService } from './services/platform/PlatformClientService';

/** Rotas do dono da plataforma. Não há rota para criar administradores: isso só acontece pelo terminal. */
export const platformRouter = Router();
const auth = new PlatformAuthService();
const clients = new PlatformClientService();

platformRouter.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
});

platformRouter.post('/auth/login', platformAuthLimiter, validateSchema(platformLoginSchema),
    handle(({ body }) => auth.login(body.email, body.password, body.code)));
platformRouter.post('/auth/setup/start', platformAuthLimiter, validateSchema(platformSetupStartSchema),
    handle(({ body }) => auth.startSetup(body.token)));
platformRouter.post('/auth/setup/finish', platformAuthLimiter, validateSchema(platformSetupFinishSchema),
    handle(({ body }) => auth.finishSetup(body.token, body.password, body.code)));

// Tudo abaixo exige sessão válida.
platformRouter.use(platformAuthMiddleware);

platformRouter.get('/me', handle(async (_req, res) => {
    const { name, email } = platformAdminOf(res);
    return { admin: { name, email } };
}));
platformRouter.post('/auth/logout', handle(async (_req, res) => {
    await auth.logout(platformAdminOf(res));
    return { message: 'Sessão encerrada.' };
}));
platformRouter.get('/clients', handle((req) => {
    const query = listPlatformClientsSchema.safeParse(req.query);
    if (!query.success) throw new PlatformError('Filtro de busca inválido.');
    return clients.list(query.data);
}));
platformRouter.post('/clients/:id/disable',
    handle((req, res) => clients.setDisabled(platformAdminOf(res), String(req.params.id), true)));
platformRouter.post('/clients/:id/enable',
    handle((req, res) => clients.setDisabled(platformAdminOf(res), String(req.params.id), false)));
platformRouter.get('/clients/:id/deletion', handle((req) => clients.deletionPreview(String(req.params.id))));
platformRouter.post('/clients/:id/delete', validateSchema(deletePlatformClientSchema),
    handle((req, res) => clients.remove(platformAdminOf(res), String(req.params.id), req.body)));
platformRouter.post('/clients', validateSchema(createPlatformClientSchema),
    handle((req, res) => clients.create(platformAdminOf(res), req.body), 201));
platformRouter.post('/clients/:id/invite',
    handle((req, res) => clients.resendInvite(platformAdminOf(res), String(req.params.id))));
platformRouter.get('/audit', handle(async () => ({ logs: await clients.audit() })));
