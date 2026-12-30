import { z } from 'zod';
import { unknownPlaceholders, type BillingTemplateKey } from '../services/gym/billing/billingRules';

const stage = z.number().int().min(-15, { message: 'No máximo 15 dias antes' }).max(60, { message: 'No máximo 60 dias depois' });
const key = z.string().max(120).regex(/^(pay:[\w-]+|plan:[\w-]+:\d{4}-\d{2}-\d{2})$/, { message: 'Cobrança inválida' });

const template = (kind: BillingTemplateKey) =>
    z
        .string()
        .trim()
        .max(600, { message: 'O texto do lembrete pode ter no máximo 600 caracteres' })
        .superRefine((text, ctx) => {
            const [unknown] = unknownPlaceholders(kind, text);
            if (unknown !== undefined) ctx.addIssue({ code: 'custom', message: `O campo {${unknown}} não existe neste lembrete` });
        });

export const billingSettingsSchema = z.object({
    body: z.object({
        enabled: z.boolean(),
        includePix: z.boolean(),
        includePlans: z.boolean(),
        stages: z.array(stage).min(1, { message: 'Escolha pelo menos um dia de cobrança' }).max(6, { message: 'Escolha no máximo 6 dias' }),
        templates: z
            .object({ upcoming: template('upcoming'), overdue: template('overdue'), plan: template('plan') })
            .optional(),
    }),
});

export const billingMarkSchema = z.object({ body: z.object({ key, stage, outcome: z.enum(['SENT', 'SKIPPED']) }) });
export const billingUndoSchema = z.object({ body: z.object({ key, stage }) });
export const billingExcludeSchema = z.object({ body: z.object({ excluded: z.boolean() }) });
