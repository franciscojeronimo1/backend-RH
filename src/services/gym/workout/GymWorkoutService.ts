import { prismaClient } from '../../../config/prismaClient';
import { GymError } from '../GymError';
import { rethrowUnique } from '../gymPrismaErrors';
import { buildWorkoutPdf } from './workoutPdf';
import {
    slugFileName,
    whatsappTextUrl,
    workoutWeekText,
    workoutWhatsappMessage,
    type WorkoutExerciseInput,
} from './workoutRules';

const exerciseSelect = {
    id: true,
    name: true,
    sets: true,
    reps: true,
    notes: true,
    sortOrder: true,
} as const;

const planSelect = {
    id: true,
    memberId: true,
    dayOfWeek: true,
    name: true,
    exercises: { select: exerciseSelect, orderBy: { sortOrder: 'asc' as const } },
} as const;

export interface WorkoutPlanInput {
    dayOfWeek: number;
    name: string;
    exercises?: WorkoutExerciseInput[];
}

export interface WorkoutPlanUpdate {
    dayOfWeek?: number;
    name?: string;
    exercises?: WorkoutExerciseInput[];
}

/** Banco usado pelo serviço. Os testes passam um banco falso; a API usa o Prisma. */
export type WorkoutDb = {
    member: {
        findFirst: (args: unknown) => Promise<{ id: string; name: string; phone: string | null } | null>;
    };
    organization: {
        findFirst: (args: unknown) => Promise<{ name: string } | null>;
    };
    gymWorkoutPlan: {
        findMany: (args: unknown) => Promise<PlanRow[]>;
        findFirst: (args: unknown) => Promise<PlanRow | null>;
        create: (args: unknown) => Promise<PlanRow>;
        update: (args: unknown) => Promise<PlanRow>;
        delete: (args: unknown) => Promise<unknown>;
    };
    gymWorkoutExercise: {
        findFirst: (args: unknown) => Promise<ExerciseRow | null>;
        create: (args: unknown) => Promise<ExerciseRow>;
        update: (args: unknown) => Promise<ExerciseRow>;
        delete: (args: unknown) => Promise<unknown>;
        deleteMany: (args: unknown) => Promise<unknown>;
        count: (args: unknown) => Promise<number>;
    };
    $transaction: <T>(fn: (tx: WorkoutDb) => Promise<T>) => Promise<T>;
};

interface PlanRow {
    id: string;
    memberId: string;
    dayOfWeek: number;
    name: string;
    exercises: ExerciseRow[];
}

interface ExerciseRow {
    id: string;
    name: string;
    sets: string;
    reps: string;
    notes: string | null;
    sortOrder: number;
    workoutPlanId?: string;
}

function exerciseData(organizationId: string, exercises: WorkoutExerciseInput[]) {
    return exercises.map((exercise, index) => ({
        organizationId,
        name: exercise.name,
        sets: exercise.sets,
        reps: exercise.reps,
        notes: exercise.notes ?? null,
        sortOrder: index,
    }));
}

export class GymWorkoutService {
    constructor(private readonly db: WorkoutDb = prismaClient as unknown as WorkoutDb) {}

    private async requireMember(organizationId: string, memberId: string) {
        const member = await this.db.member.findFirst({
            where: { id: memberId, organizationId },
            select: { id: true, name: true, phone: true },
        });
        if (!member) throw new GymError('Aluno não encontrado', 404);
        return member;
    }

    private async requirePlan(organizationId: string, workoutId: string) {
        const plan = await this.db.gymWorkoutPlan.findFirst({
            where: { id: workoutId, organizationId },
            select: planSelect,
        });
        if (!plan) throw new GymError('Treino não encontrado', 404);
        return plan;
    }

    async list(organizationId: string, memberId: string) {
        await this.requireMember(organizationId, memberId);
        const plans = await this.db.gymWorkoutPlan.findMany({
            where: { organizationId, memberId },
            orderBy: { dayOfWeek: 'asc' },
            select: planSelect,
        });
        return { workouts: plans };
    }

    async create(organizationId: string, memberId: string, input: WorkoutPlanInput) {
        await this.requireMember(organizationId, memberId);
        const exercises = input.exercises ?? [];
        try {
            const workout = await this.db.gymWorkoutPlan.create({
                data: {
                    organizationId,
                    memberId,
                    dayOfWeek: input.dayOfWeek,
                    name: input.name,
                    exercises: { create: exerciseData(organizationId, exercises) },
                },
                select: planSelect,
            });
            return { message: 'Treino cadastrado', workout };
        } catch (error) {
            rethrowUnique(error, { dayOfWeek: 'Este aluno já tem treino neste dia da semana.' });
        }
    }

    async update(organizationId: string, workoutId: string, input: WorkoutPlanUpdate) {
        await this.requirePlan(organizationId, workoutId);
        try {
            const workout = await this.db.$transaction(async (tx) => {
                if (input.exercises) {
                    await tx.gymWorkoutExercise.deleteMany({ where: { organizationId, workoutPlanId: workoutId } });
                }
                return tx.gymWorkoutPlan.update({
                    where: { id: workoutId },
                    data: {
                        ...(input.dayOfWeek !== undefined ? { dayOfWeek: input.dayOfWeek } : {}),
                        ...(input.name !== undefined ? { name: input.name } : {}),
                        ...(input.exercises
                            ? { exercises: { create: exerciseData(organizationId, input.exercises) } }
                            : {}),
                    },
                    select: planSelect,
                });
            });
            return { message: 'Treino atualizado', workout };
        } catch (error) {
            if (error instanceof GymError) throw error;
            rethrowUnique(error, { dayOfWeek: 'Este aluno já tem treino neste dia da semana.' });
        }
    }

    async remove(organizationId: string, workoutId: string) {
        await this.requirePlan(organizationId, workoutId);
        await this.db.gymWorkoutExercise.deleteMany({ where: { organizationId, workoutPlanId: workoutId } });
        await this.db.gymWorkoutPlan.delete({ where: { id: workoutId } });
        return { message: 'Treino removido' };
    }

    async addExercise(organizationId: string, workoutId: string, input: WorkoutExerciseInput) {
        await this.requirePlan(organizationId, workoutId);
        const count = await this.db.gymWorkoutExercise.count({ where: { organizationId, workoutPlanId: workoutId } });
        if (count >= 40) throw new GymError('Cada treino aceita no máximo 40 exercícios');
        const exercise = await this.db.gymWorkoutExercise.create({
            data: {
                organizationId,
                workoutPlanId: workoutId,
                name: input.name,
                sets: input.sets,
                reps: input.reps,
                notes: input.notes ?? null,
                sortOrder: count,
            },
            select: exerciseSelect,
        });
        return { message: 'Exercício cadastrado', exercise };
    }

    async updateExercise(organizationId: string, exerciseId: string, input: Partial<WorkoutExerciseInput>) {
        const current = await this.db.gymWorkoutExercise.findFirst({
            where: { id: exerciseId, organizationId },
            select: { ...exerciseSelect, workoutPlanId: true },
        });
        if (!current) throw new GymError('Exercício não encontrado', 404);
        const exercise = await this.db.gymWorkoutExercise.update({
            where: { id: exerciseId },
            data: {
                ...(input.name !== undefined ? { name: input.name } : {}),
                ...(input.sets !== undefined ? { sets: input.sets } : {}),
                ...(input.reps !== undefined ? { reps: input.reps } : {}),
                ...(input.notes !== undefined ? { notes: input.notes } : {}),
            },
            select: exerciseSelect,
        });
        return { message: 'Exercício atualizado', exercise };
    }

    async removeExercise(organizationId: string, exerciseId: string) {
        const current = await this.db.gymWorkoutExercise.findFirst({
            where: { id: exerciseId, organizationId },
            select: { id: true },
        });
        if (!current) throw new GymError('Exercício não encontrado', 404);
        await this.db.gymWorkoutExercise.delete({ where: { id: exerciseId } });
        return { message: 'Exercício removido' };
    }

    private async weekPayload(organizationId: string, memberId: string) {
        const member = await this.requireMember(organizationId, memberId);
        const org = await this.db.organization.findFirst({
            where: { id: organizationId },
            select: { name: true },
        });
        const { workouts } = await this.list(organizationId, memberId);
        if (workouts.length === 0) throw new GymError('Cadastre pelo menos um treino antes de gerar o PDF');
        return {
            member,
            gymName: org?.name ?? 'Academia',
            plans: workouts,
            fileName: `treino-semana-${slugFileName(member.name)}.pdf`,
        };
    }

    async pdf(organizationId: string, memberId: string) {
        const payload = await this.weekPayload(organizationId, memberId);
        const buffer = await buildWorkoutPdf({
            memberName: payload.member.name,
            gymName: payload.gymName,
            plans: payload.plans,
        });
        return { buffer, fileName: payload.fileName };
    }

    /**
     * Prepara o envio pelo WhatsApp.
     * O sistema não tem API oficial: devolve o PDF e o link wa.me. Quem envia anexa o arquivo e confirma.
     */
    async whatsappHandoff(organizationId: string, memberId: string) {
        const payload = await this.weekPayload(organizationId, memberId);
        const buffer = await buildWorkoutPdf({
            memberName: payload.member.name,
            gymName: payload.gymName,
            plans: payload.plans,
        });
        const weekText = workoutWeekText({
            memberName: payload.member.name,
            gymName: payload.gymName,
            plans: payload.plans,
        });
        const message = workoutWhatsappMessage(payload.member.name, weekText);
        return {
            fileName: payload.fileName,
            pdfBase64: buffer.toString('base64'),
            phone: payload.member.phone,
            message,
            whatsappUrl: whatsappTextUrl(payload.member.phone, message),
            delivery: 'manual-attach' as const,
        };
    }
}
