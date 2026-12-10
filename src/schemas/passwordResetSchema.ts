import { z } from 'zod';

export const forgotPasswordSchema = z.object({
    body: z.object({
        email: z.email({ message: 'O email precisa ser válido' }),
    }),
});

export const resetPasswordSchema = z.object({
    body: z.object({
        token: z.string().min(20, { message: 'Link inválido' }).max(200),
        password: z.string().min(6, { message: 'A senha precisa ter no mínimo 6 caracteres' }),
    }),
});
