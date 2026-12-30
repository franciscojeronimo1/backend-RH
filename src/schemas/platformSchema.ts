import { z } from 'zod';

const token = z.string().min(20, { message: 'Link inválido' }).max(200, { message: 'Link inválido' });
const email = z.string().trim().pipe(z.email({ message: 'Informe um e-mail válido' }).max(254));
const code = z.string().trim().regex(/^\d{6}$/, { message: 'Informe os 6 dígitos do autenticador' });
// O bcrypt ignora o que passa de 72 bytes.
const password = (min: number) =>
    z
        .string()
        .min(min, { message: `A senha precisa ter no mínimo ${min} caracteres` })
        .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, { message: 'Senha longa demais' });
const name = (label: string, min: number) =>
    z.string().trim().min(min, { message: `${label} precisa ter no mínimo ${min} caracteres` }).max(120);

const body = <T extends z.ZodRawShape>(shape: T) => z.object({ body: z.object(shape) });

export const platformLoginSchema = body({ email, password: z.string().min(1).max(200), code });
export const platformSetupStartSchema = body({ token });
export const platformSetupFinishSchema = body({ token, password: password(12), code });

export const createPlatformClientSchema = body({
    organizationName: name('O nome da empresa', 2),
    ownerName: name('O nome do responsável', 3),
    ownerEmail: email,
    businessType: z.enum(['GYM', 'STANDARD']),
    billing: z.enum(['MANUAL', 'STRIPE']),
});

export const listPlatformClientsSchema = z.object({
    page: z.coerce.number().int().min(1).max(100000).optional(),
    search: z.string().trim().max(100).optional(),
    status: z.enum(['active', 'disabled']).optional(),
});
export const deletePlatformClientSchema = body({ confirmName: z.string().min(1).max(500), code });

export const inviteTokenSchema = body({ token });
export const acceptInviteSchema = body({ token, password: password(8) });
