import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { Request } from 'express';

// Rate limiter geral: por usuário (quando autenticado) ou por IP (rotas públicas).

export const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: 300, // 300 requisições por janela (por usuário ou por IP)
    message: 'Muitas requisições. Aguarde alguns minutos e tente novamente.',
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
        const user = (req as Request & { user?: { id: string } }).user;
        return user?.id ?? ipKeyGenerator(req.ip ?? 'unknown');
    },
});

// Rate limiter mais restritivo para login (proteção contra brute force)
export const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max:10, // máximo de 10 tentativas de login por IP
    message: 'Muitas tentativas de login. Tente novamente em 15 minutos.',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true, // não conta requisições bem-sucedidas
});

// Rate limiter para recuperação de senha (pedido de e-mail e troca com token)
export const passwordResetLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: 5, // máximo de 5 tentativas por IP
    message: 'Muitas tentativas de recuperação de senha. Tente novamente em 15 minutos.',
    standardHeaders: true,
    legacyHeaders: false,
});

// Rate limiter do acesso ao painel do dono da plataforma (a conta também bloqueia no banco)
export const platformAuthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: { error: 'Muitas tentativas', message: 'Muitas tentativas. Tente novamente em 15 minutos.' },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
});

// Rate limiter do convite de primeiro acesso
export const inviteLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: { error: 'Muitas tentativas', message: 'Muitas tentativas. Tente novamente em 15 minutos.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// Impede que alguém com um token roubado fique tentando adivinhar a senha atual
export const currentPasswordLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: { error: 'Muitas tentativas', message: 'Muitas tentativas com a senha atual. Tente novamente em 15 minutos.' },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    skip: (req: Request) => !req.body?.currentPassword,
    keyGenerator: (req: Request) => req.user?.id ?? ipKeyGenerator(req.ip ?? 'unknown'),
});

// Rate limiter para checkout (proteção contra abuso)
export const checkoutLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hora
    max: 10, // máximo de 10 sessões de checkout por usuário/IP por hora
    message: 'Muitas tentativas de checkout. Tente novamente em 1 hora.',
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
        const user = (req as Request & { user?: { id: string } }).user;
        return user?.id ?? ipKeyGenerator(req.ip ?? 'unknown');
    },
});

