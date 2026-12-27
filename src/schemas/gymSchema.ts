import { z } from 'zod';

const days = (min: number, max: number) =>
    z.number().int({ message: 'Use um número inteiro' }).min(min, { message: `Mínimo ${min}` }).max(max, { message: `Máximo ${max}` });

export const updateGymSettingsSchema = z.object({
    body: z
        .object({
            atRiskAfterDays: days(1, 180).optional(),
            inactiveAfterDays: days(2, 365).optional(),
            autoDeactivate: z.boolean().optional(),
            autoReactivateOnCheckIn: z.boolean().optional(),
            planExpiringNoticeDays: days(0, 60).optional(),
            deactivateOnPlanExpired: z.boolean().optional(),
            planExpiredGraceDays: days(0, 90).optional(),
            notifyAtRisk: z.boolean().optional(),
            accessPassbackEnabled: z.boolean().optional(),
            accessPassbackMinutes: days(1, 24 * 60).optional(),
            accessBlockOnOverdue: z.boolean().optional(),
            telegramDigestEnabled: z.boolean().optional(),
            telegramDigestHour: z.number().int().min(0).max(23).optional(),
            telegramAlertPixPaid: z.boolean().optional(),
            telegramAlertAccessDenied: z.boolean().optional(),
            telegramAlertPlanExpiring: z.boolean().optional(),
            telegramAlertAtRisk: z.boolean().optional(),
            telegramAlertExpense: z.boolean().optional(),
        })
        .strict(),
});

const credentialType = z.enum(['PASSWORD', 'CARD', 'FINGERPRINT', 'FACE']);

export const accessValidateSchema = z.object({
    body: z
        .object({
            credentialType,
            value: z.string().min(1).max(512),
        })
        .strict(),
});

export const createAccessDeviceSchema = z.object({
    body: z
        .object({
            name: z.string().trim().min(2).max(80),
            brand: z.enum(['TOPDATA', 'CONTROLID', 'HENRY', 'GENERIC']).optional(),
            model: z.string().trim().max(80).nullable().optional(),
            connection: z.enum(['TCP', 'SERIAL', 'USB']).optional(),
            host: z.string().trim().max(120).nullable().optional(),
            port: z.number().int().min(1).max(65535).nullable().optional(),
            mode: z.enum(['ONLINE', 'OFFLINE']).optional(),
            supportedCredentialTypes: z.array(credentialType).optional(),
            active: z.boolean().optional(),
        })
        .strict(),
});

export const updateAccessDeviceSchema = z.object({
    body: createAccessDeviceSchema.shape.body.partial(),
});

export const setMemberAccessPasswordSchema = z.object({
    body: z.object({ accessCode: z.string().min(4).max(8) }).strict(),
});

export const upsertMemberCardSchema = z.object({
    body: z
        .object({
            cardNumber: z.string().min(1).max(64),
            label: z.string().max(80).nullable().optional(),
        })
        .strict(),
});

export const fingerprintEnrollSchema = z.object({
    body: z
        .object({
            fingerIndex: z.number().int().min(0).max(9).optional(),
            label: z.string().max(80).nullable().optional(),
            deviceId: z.string().uuid().optional(),
        })
        .strict(),
});

export const setCredentialActiveSchema = z.object({
    body: z.object({ active: z.boolean() }).strict(),
});

export const completeEnrollmentSchema = z.object({
    body: z
        .object({
            template: z.string().min(10),
            deviceUserId: z.string().max(64).nullable().optional(),
            identifier: z.string().max(64).nullable().optional(),
        })
        .strict(),
});

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'Data deve estar no formato AAAA-MM-DD' });

/** Texto opcional: '' ou só espaços vira null. */
const optionalText = (max: number) =>
    z
        .string()
        .max(max, { message: `Máximo ${max} caracteres` })
        .nullable()
        .optional()
        .transform((v) => (v === undefined ? undefined : v === null || v.trim() === '' ? null : v.trim()));

const optionalDigits = (min: number, max: number, label: string) =>
    z
        .string()
        .nullable()
        .optional()
        .transform((v) => (v === undefined ? undefined : v === null ? null : v.replace(/\D/g, '') || null))
        .refine((v) => v === undefined || v === null || (v.length >= min && v.length <= max), {
            message: `${label} deve ter de ${min} a ${max} dígitos`,
        });

const memberFields = {
    cpf: optionalDigits(11, 11, 'CPF'),
    phone: optionalDigits(10, 13, 'Telefone'),
    email: z
        .union([z.string().trim().email({ message: 'Email inválido' }), z.literal(''), z.null()])
        .optional()
        .transform((v) => (v === '' ? null : v)),
    birthDate: z
        .union([ymd, z.literal(''), z.null()])
        .optional()
        .transform((v) => (v === '' ? null : v)),
    notes: optionalText(1000),
    /** Senha numérica da catraca. Vazio no cadastro = o sistema gera uma. */
    accessCode: optionalDigits(4, 8, 'Senha da catraca'),
    autoControl: z.boolean().optional(),
};

export const createGymMemberSchema = z.object({
    body: z
        .object({
            name: z.string().trim().min(2, { message: 'Informe o nome do aluno' }).max(120),
            ...memberFields,
            /** Matrícula inicial opcional */
            planId: z.string().min(1).optional(),
            startDate: ymd.optional(),
        })
        .strict(),
});

export const updateGymMemberSchema = z.object({
    body: z
        .object({
            name: z.string().trim().min(2, { message: 'Informe o nome do aluno' }).max(120).optional(),
            ...memberFields,
        })
        .strict(),
});

export const createCheckInSchema = z.object({
    body: z
        .object({
            memberId: z.string().min(1, { message: 'Informe o aluno' }),
        })
        .strict(),
});

export const createMembershipSchema = z.object({
    body: z
        .object({
            /** Plano cadastrado; ou então planName + price + endDate para um plano avulso */
            planId: z.string().min(1).optional(),
            planName: z.string().trim().min(1).max(80).optional(),
            price: z.number().min(0).max(100000).optional(),
            startDate: ymd.optional(),
            endDate: ymd.optional(),
            /** Já registra a primeira mensalidade como paga */
            paid: z.boolean().optional(),
            paymentMethod: z.enum(['CASH', 'PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'TRANSFER', 'OTHER']).optional(),
            notes: optionalText(500),
        })
        .strict()
        .refine((b) => b.planId || (b.planName && b.price !== undefined && b.endDate), {
            message: 'Escolha um plano ou informe nome, valor e vencimento',
        }),
});

export const payPaymentSchema = z.object({
    body: z
        .object({
            method: z.enum(['CASH', 'PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'TRANSFER', 'OTHER']),
            amount: z.number().min(0).max(100000).optional(),
        })
        .strict(),
});

const planBody = {
    name: z.string().trim().min(1, { message: 'Informe o nome do plano' }).max(80),
    description: optionalText(300),
    price: z.number().min(0).max(100000),
    durationMonths: z.number().int().min(0).max(36),
    durationDays: z.number().int().min(0).max(365),
    active: z.boolean(),
};

const hasDuration = (b: { durationMonths?: number; durationDays?: number }) =>
    b.durationMonths === undefined && b.durationDays === undefined
        ? true
        : (b.durationMonths ?? 0) + (b.durationDays ?? 0) > 0;

export const createMembershipPlanSchema = z.object({
    body: z
        .object({
            ...planBody,
            durationMonths: planBody.durationMonths.default(1),
            durationDays: planBody.durationDays.default(0),
            active: planBody.active.default(true),
        })
        .strict()
        .refine(hasDuration, { message: 'O plano precisa ter duração (meses ou dias)' }),
});

const gymExpenseCategory = z.enum([
    'RENT',
    'PAYROLL',
    'UTILITIES',
    'EQUIPMENT',
    'MAINTENANCE',
    'SUPPLIES',
    'MARKETING',
    'TAXES',
    'OTHER',
]);

export const createGymExpenseSchema = z.object({
    body: z
        .object({
            amount: z.number().min(0.01).max(1_000_000),
            description: z.string().trim().min(2).max(200),
            category: gymExpenseCategory.optional(),
            paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD'),
            recurring: z.boolean().optional(),
        })
        .strict(),
});

export const updateRecurringExpenseSchema = z.object({
    body: z
        .object({
            amount: z.number().min(0.01).max(1_000_000).optional(),
            description: z.string().trim().min(2).max(200).optional(),
            category: gymExpenseCategory.optional(),
            dayOfMonth: z.number().int().min(1).max(28).optional(),
            active: z.boolean().optional(),
        })
        .strict(),
});

export const updateGymExpenseSchema = z.object({
    body: z
        .object({
            amount: z.number().min(0.01).max(1_000_000).optional(),
            description: z.string().trim().min(2).max(200).optional(),
            category: gymExpenseCategory.optional(),
            paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .strict(),
});

export const updateMembershipPlanSchema = z.object({
    body: z
        .object({
            name: planBody.name.optional(),
            description: planBody.description,
            price: planBody.price.optional(),
            durationMonths: planBody.durationMonths.optional(),
            durationDays: planBody.durationDays.optional(),
            active: planBody.active.optional(),
        })
        .strict(),
});

const importFieldIndex = z.number().int().min(0).max(500).nullable().optional();

const workoutExerciseFields = {
    name: z.string().trim().min(1, { message: 'Informe o nome do exercício' }).max(80),
    sets: z.string().trim().min(1, { message: 'Informe as séries' }).max(20),
    reps: z.string().trim().min(1, { message: 'Informe as repetições' }).max(40),
    notes: optionalText(200),
};

const workoutExerciseBody = z.object(workoutExerciseFields).strict();

/** 0 = segunda-feira … 6 = domingo. */
const dayOfWeek = z
    .number()
    .int({ message: 'Use um número inteiro' })
    .min(0, { message: 'Dia da semana deve ser de 0 (segunda) a 6 (domingo)' })
    .max(6, { message: 'Dia da semana deve ser de 0 (segunda) a 6 (domingo)' });

export const createGymWorkoutSchema = z.object({
    body: z
        .object({
            dayOfWeek,
            name: z.string().trim().min(2, { message: 'Informe o nome do treino' }).max(80),
            exercises: z.array(workoutExerciseBody).max(40).optional(),
        })
        .strict(),
});

export const updateGymWorkoutSchema = z.object({
    body: z
        .object({
            dayOfWeek: dayOfWeek.optional(),
            name: z.string().trim().min(2, { message: 'Informe o nome do treino' }).max(80).optional(),
            exercises: z.array(workoutExerciseBody).max(40).optional(),
        })
        .strict()
        .refine((body) => body.dayOfWeek !== undefined || body.name !== undefined || body.exercises !== undefined, {
            message: 'Informe o que deseja alterar',
        }),
});

export const createGymWorkoutExerciseSchema = z.object({
    body: workoutExerciseBody,
});

export const updateGymWorkoutExerciseSchema = z.object({
    body: z
        .object({
            name: workoutExerciseFields.name.optional(),
            sets: workoutExerciseFields.sets.optional(),
            reps: workoutExerciseFields.reps.optional(),
            notes: workoutExerciseFields.notes,
        })
        .strict()
        .refine((body) => body.name !== undefined || body.sets !== undefined || body.reps !== undefined || body.notes !== undefined, {
            message: 'Informe o que deseja alterar',
        }),
});

/** Importação de alunos (arquivo em base64; mapeamento coluna → campo opcional). */
export const importGymMembersSchema = z.object({
    body: z
        .object({
            file: z.string().min(1, { message: 'Envie o arquivo' }),
            fileName: z.string().max(255).optional(),
            headerRow: z.number().int().min(0).max(1000).optional(),
            mapping: z
                .object({
                    name: importFieldIndex,
                    cpf: importFieldIndex,
                    phone: importFieldIndex,
                    phone2: importFieldIndex,
                    email: importFieldIndex,
                    birthDate: importFieldIndex,
                    accessCode: importFieldIndex,
                    externalCode: importFieldIndex,
                    rg: importFieldIndex,
                    gender: importFieldIndex,
                    address: importFieldIndex,
                    district: importFieldIndex,
                    city: importFieldIndex,
                    state: importFieldIndex,
                    zip: importFieldIndex,
                    status: importFieldIndex,
                    planName: importFieldIndex,
                    planPrice: importFieldIndex,
                    planStart: importFieldIndex,
                    memberSince: importFieldIndex,
                    planEnd: importFieldIndex,
                    notes: importFieldIndex,
                })
                .strict()
                .optional(),
            duplicates: z.enum(['skip', 'update']).optional(),
            createPlans: z.boolean().optional(),
            importInactive: z.boolean().optional(),
        })
        .strict(),
});
