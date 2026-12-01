import cors from 'cors';
import helmet from 'helmet';
import "dotenv/config";
import express from 'express';
import { router } from './routes';
import { errorHandler } from './middlewares/errorHandler';
import { optionalAuthMiddleware } from './middlewares/authMiddleware';
import { generalLimiter } from './middlewares/rateLimiter';
import { StripeWebhookController } from './controllers/subscription/StripeWebhookController';
import { startGymScheduler } from './jobs/gymScheduler';
import { ensureTelegramWebhook } from './services/gym/telegram/TelegramBotClient';

const app = express();

// Segurança: Helmet para headers de segurança
app.use(helmet());

// CORS configurado
app.use(cors());

// Opcional: define req.user se token válido (para rate limit por usuário em rotas autenticadas)
app.use(optionalAuthMiddleware);
// Rate limiting: por usuário (quando autenticado) ou por IP; 300 req/15min
app.use(generalLimiter);

// Webhook Stripe - DEVE vir antes do express.json() para receber body raw (verificação de assinatura)
const stripeWebhookController = new StripeWebhookController();
app.use('/subscription/webhook', express.raw({ type: 'application/json' }), (req, res, next) => {
    stripeWebhookController.handle(req, res).catch(next);
});

// Body parser
app.use(express.json({ limit: '10mb' }));

// Rotas
app.use(router);

// Error handler (deve ser o último)
app.use(errorHandler);

const PORT = process.env.PORT || 3333;

const server = app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  // Rotina automática de alunos (academia): diária + uma vez ao subir. Idempotente.
  startGymScheduler();
  void ensureTelegramWebhook().catch((e) =>
    console.error('[telegram] Falha ao configurar webhook:', e instanceof Error ? e.message : e)
  );
});

// Timeout de requisição: 60s (evita que o cliente desista antes do backend responder em cold start do Neon)
server.timeout = 60000;
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;