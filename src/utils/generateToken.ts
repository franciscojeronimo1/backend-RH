import jwt from 'jsonwebtoken';

interface TokenPayload {
    id: string;
    email: string;
    role: string;
    ver: number;
}

/** Tokens emitidos antes desta verificação não têm `ver` e contam como versão 0. */
export const isSessionCurrent = (tokenVersion: number | undefined, currentVersion: number): boolean =>
    (tokenVersion ?? 0) === currentVersion;

export const generateToken = (payload: TokenPayload): string => {
    const jwtSecret = process.env.JWT_SECRET;
    
    if (!jwtSecret) {
        throw new Error('JWT_SECRET não está configurado. Configure a variável de ambiente JWT_SECRET.');
    }
    
    return jwt.sign(payload, jwtSecret, { expiresIn: '7d' });
};

