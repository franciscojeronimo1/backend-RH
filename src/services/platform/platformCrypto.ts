import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import jwt from 'jsonwebtoken';
import { decryptSecret, encryptSecret } from '../gym/pix/mpOAuth';

export const PLATFORM_SESSION_SECONDS = 2 * 60 * 60;
const AUDIENCE = 'cgs-platform';
const TOTP_PERIOD = 30;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * Chaves próprias do painel, derivadas do segredo do servidor.
 * Um token de cliente nunca vale no painel, e vice-versa.
 */
function deriveKey(purpose: string): Buffer {
    const secret = process.env.PLATFORM_SECRET?.trim() || process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET não está configurado.');
    return createHmac('sha256', secret).update(`cgs-platform:${purpose}`).digest();
}

export function newOneTimeToken(): string {
    return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

export function sealTotpSecret(secret: string): string {
    return encryptSecret(secret, deriveKey('totp'));
}

export function openTotpSecret(sealed: string): string {
    return decryptSecret(sealed, deriveKey('totp'));
}

export function signPlatformSession(adminId: string, version: number): string {
    return jwt.sign({ ver: version }, deriveKey('session'), {
        subject: adminId,
        audience: AUDIENCE,
        algorithm: 'HS256',
        expiresIn: PLATFORM_SESSION_SECONDS,
    });
}

export function verifyPlatformSession(token: string): { adminId: string; version: number } | null {
    try {
        const payload = jwt.verify(token, deriveKey('session'), { audience: AUDIENCE, algorithms: ['HS256'] });
        if (typeof payload === 'string' || !payload.sub || typeof payload.ver !== 'number') return null;
        return { adminId: payload.sub, version: payload.ver };
    } catch {
        return null;
    }
}

// ---------- TOTP (RFC 6238), compatível com Google Authenticator, Authy etc. ----------

export function base32Encode(data: Buffer): string {
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of data) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += BASE32[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
        value &= (1 << bits) - 1;
    }
    if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
    return out;
}

function base32Decode(text: string): Buffer {
    let bits = 0;
    let value = 0;
    const out: number[] = [];
    for (const char of text.toUpperCase()) {
        const index = BASE32.indexOf(char);
        if (index < 0) throw new Error('Segredo TOTP inválido');
        value = (value << 5) | index;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
        value &= (1 << bits) - 1;
    }
    return Buffer.from(out);
}

export function newTotpSecret(): string {
    return base32Encode(randomBytes(20));
}

export function totpStep(now = Date.now()): number {
    return Math.floor(now / 1000 / TOTP_PERIOD);
}

export function totpCode(secret: string, step: number): string {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step), 0);
    const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
    const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
    const number = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
    return number.toString().padStart(6, '0');
}

/**
 * Devolve o intervalo de 30s que bateu com o código, ou null.
 * Aceita 30s de diferença no relógio e recusa códigos já usados (step <= lastStep).
 */
export function verifyTotp(secret: string, code: string, lastStep: number | null, now = Date.now()): number | null {
    if (!/^\d{6}$/.test(code)) return null;
    const current = totpStep(now);
    for (const step of [current - 1, current, current + 1]) {
        if (lastStep !== null && step <= lastStep) continue;
        if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
    }
    return null;
}

export function totpUri(secret: string, email: string): string {
    const issuer = 'Sistema CGS';
    const label = encodeURIComponent(`${issuer}:${email}`);
    return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=${TOTP_PERIOD}`;
}
