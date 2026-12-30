import { prismaClient } from '../../../config/prismaClient';
import { GymError } from '../GymError';
import { GymSettingsService } from '../GymSettingsService';
import { addToYmd, dbDateToYmd, todayYmd, ymdToDbDate } from '../gymDates';
import { GymPixService } from '../pix/GymPixService';
import { isReconcilable } from '../pix/pixReconcile';
import {
    BILLING_TAIL_DAYS,
    DEFAULT_TEMPLATES,
    TEMPLATE_VARS,
    billingMessage,
    currentStage,
    daysBetween,
    normalizeStages,
    templateToStore,
    type BillingKind,
    type BillingTemplates,
} from './billingRules';

export interface BillingSettings {
    enabled: boolean;
    includePix: boolean;
    includePlans: boolean;
    stages: number[];
    templates?: BillingTemplates;
}

interface Candidate {
    key: string;
    kind: BillingKind;
    paymentId: string | null;
    member: { id: string; name: string; phone: string | null };
    dueDate: string;
    amount: number | null;
    planName: string | null;
}

const memberSelect = { id: true, name: true, phone: true } as const;
/** Alunos desativados manualmente ficam fora da fila. */
const reachable = { billingOptOut: false, OR: [{ deactivationReason: null }, { deactivationReason: { not: 'MANUAL' as const } }] };

export class GymBillingService {
    private settingsService = new GymSettingsService();

    async getSettings(organizationId: string) {
        const s = await this.settingsService.get(organizationId);
        return {
            templates: {
                upcoming: s.billingTemplateUpcoming ?? DEFAULT_TEMPLATES.upcoming,
                overdue: s.billingTemplateOverdue ?? DEFAULT_TEMPLATES.overdue,
                plan: s.billingTemplatePlan ?? DEFAULT_TEMPLATES.plan,
            },
            defaultTemplates: DEFAULT_TEMPLATES,
            templateVars: TEMPLATE_VARS,
            enabled: s.billingQueueEnabled,
            includePix: s.billingIncludePix,
            includePlans: s.billingIncludePlans,
            stages: normalizeStages(s.billingStages),
        };
    }

    async updateSettings(organizationId: string, data: BillingSettings) {
        await this.settingsService.get(organizationId);
        await prismaClient.gymSettings.update({
            where: { organizationId },
            data: {
                billingQueueEnabled: data.enabled,
                billingIncludePix: data.includePix,
                billingIncludePlans: data.includePlans,
                billingStages: normalizeStages(data.stages),
                ...(data.templates && {
                    billingTemplateUpcoming: templateToStore('upcoming', data.templates.upcoming),
                    billingTemplateOverdue: templateToStore('overdue', data.templates.overdue),
                    billingTemplatePlan: templateToStore('plan', data.templates.plan),
                }),
            },
        });
        return this.getSettings(organizationId);
    }

    async queue(organizationId: string) {
        const settings = await this.getSettings(organizationId);
        const excluded = await prismaClient.member.findMany({
            where: { organizationId, billingOptOut: true },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
        });
        if (!settings.enabled || settings.stages.length === 0) {
            return { settings, pixEnabled: false, items: [], excluded };
        }

        const today = todayYmd();
        const first = settings.stages[0]!;
        const last = settings.stages[settings.stages.length - 1]!;
        const range = {
            gte: ymdToDbDate(addToYmd(today, 0, -(last + BILLING_TAIL_DAYS))),
            lte: ymdToDbDate(addToYmd(today, 0, -first)),
        };
        const paymentWhere = { organizationId, status: 'PENDING' as const, dueDate: range, amount: { gt: 0 }, member: reachable };
        const loadPayments = () => prismaClient.payment.findMany({ where: paymentWhere, include: { member: { select: memberSelect } } });

        const pix = new GymPixService();
        const pixEnabled = await pix.isEnabledFor(organizationId);
        let payments = await loadPayments();
        // Não cobra quem já pagou um Pix cujo aviso se perdeu.
        if (pixEnabled && payments.some((p) => isReconcilable(p))) {
            const { settled } = await pix.reconcilePending({ organizationId });
            if (settled > 0) payments = await loadPayments();
        }

        const candidates: Candidate[] = payments.map((p) => ({
            key: `pay:${p.id}`,
            kind: 'PAYMENT',
            paymentId: p.id,
            member: p.member,
            dueDate: dbDateToYmd(p.dueDate)!,
            amount: Number(p.amount.toString()),
            planName: null,
        }));

        if (settings.includePlans) {
            const members = await prismaClient.member.findMany({
                where: {
                    organizationId,
                    ...reachable,
                    planExpiresAt: range,
                    // Quem já tem mensalidade pendente recebe só a cobrança dela.
                    payments: { none: { status: 'PENDING' } },
                },
                select: { ...memberSelect, planName: true, planExpiresAt: true },
            });
            for (const { planName, planExpiresAt, ...member } of members) {
                const dueDate = dbDateToYmd(planExpiresAt)!;
                candidates.push({ key: `plan:${member.id}:${dueDate}`, kind: 'PLAN', paymentId: null, member, dueDate, amount: null, planName });
            }
        }

        const [handled, org] = await Promise.all([
            prismaClient.billingReminder.groupBy({
                by: ['targetKey'],
                where: { organizationId, targetKey: { in: candidates.map((c) => c.key) } },
                _max: { stage: true },
            }),
            prismaClient.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } }),
        ]);
        const lastHandled = new Map(handled.map((h) => [h.targetKey, h._max.stage]));

        const items = candidates
            .flatMap((c) => {
                const offset = daysBetween(c.dueDate, today);
                const stage = currentStage(settings.stages, offset, lastHandled.get(c.key) ?? null);
                if (stage === null) return [];
                const message = billingMessage({ kind: c.kind, memberName: c.member.name, gymName: org.name, dueYmd: c.dueDate, offset, amount: c.amount, planName: c.planName, templates: settings.templates });
                return [{ ...c, offset, stage, message }];
            })
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.member.name.localeCompare(b.member.name));

        return { settings, pixEnabled, items, excluded };
    }

    async mark(organizationId: string, input: { key: string; stage: number; outcome: 'SENT' | 'SKIPPED' }) {
        const [type, id] = input.key.split(':');
        const memberId =
            type === 'pay'
                ? (await prismaClient.payment.findFirst({ where: { id: id!, organizationId }, select: { memberId: true } }))?.memberId
                : (await prismaClient.member.findFirst({ where: { id: id!, organizationId }, select: { id: true } }))?.id;
        if (!memberId) throw new GymError('Cobrança não encontrada', 404);

        await prismaClient.billingReminder.upsert({
            where: { organizationId_targetKey_stage: { organizationId, targetKey: input.key, stage: input.stage } },
            create: { organizationId, memberId, targetKey: input.key, stage: input.stage, outcome: input.outcome },
            update: { outcome: input.outcome },
        });
        return { ok: true };
    }

    async undo(organizationId: string, input: { key: string; stage: number }) {
        await prismaClient.billingReminder.deleteMany({ where: { organizationId, targetKey: input.key, stage: input.stage } });
        return { ok: true };
    }

    async setExcluded(organizationId: string, memberId: string, excluded: boolean) {
        const { count } = await prismaClient.member.updateMany({
            where: { id: memberId, organizationId },
            data: { billingOptOut: excluded },
        });
        if (count === 0) throw new GymError('Aluno não encontrado', 404);
        return { ok: true };
    }
}
