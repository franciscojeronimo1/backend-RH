import { z } from 'zod';

export const createStaffSchema = z.object({
    body: z.object({
        name: z.string().min(3, { message: "O nome precisa ter no mínimo 3 caracteres"}),
        email: z.email({ message: "O email precisa ser válido"}),
        password: z.string().min(6, { message: "A senha precisa ter no mínimo 6 caracteres"}),
    }),
});

export const updateUserSchema = z.object({
    body: z.object({
        name: z.string().min(3, { message: "O nome precisa ter no mínimo 3 caracteres"}).optional(),
        email: z.email({ message: "O email precisa ser válido"}).optional(),
        password: z.string().min(6, { message: "A senha precisa ter no mínimo 6 caracteres"}).optional(),
        currentPassword: z.string().min(1, { message: "Informe a senha atual"}).max(200).optional(),
        role: z.enum(['STAFF', 'ADMIN'], { message: "O role deve ser STAFF ou ADMIN"}).optional(),
    }),
});

export type UpdateUserSchema = z.infer<typeof updateUserSchema>;