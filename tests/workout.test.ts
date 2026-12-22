import './helpers/noDbEnv';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { GymError } from '../src/services/gym/GymError';
import { GymWorkoutService, type WorkoutDb } from '../src/services/gym/workout/GymWorkoutService';
import { buildWorkoutPdf } from '../src/services/gym/workout/workoutPdf';
import { workoutWeekText, whatsappTextUrl } from '../src/services/gym/workout/workoutRules';
import { createGymWorkoutSchema } from '../src/schemas/gymSchema';

const ORG = 'org-1';
const OTHER_ORG = 'org-2';
const MEMBER = 'member-1';

interface Plan {
    id: string;
    organizationId: string;
    memberId: string;
    dayOfWeek: number;
    name: string;
}

interface Exercise {
    id: string;
    organizationId: string;
    workoutPlanId: string;
    name: string;
    sets: string;
    reps: string;
    notes: string | null;
    sortOrder: number;
}

function createFakeDb(): WorkoutDb {
    const members = [
        { id: MEMBER, organizationId: ORG, name: 'Ana Beatriz', phone: '11988887777' },
        { id: 'member-other', organizationId: OTHER_ORG, name: 'Outro', phone: null },
    ];
    const plans: Plan[] = [];
    const exercises: Exercise[] = [];
    let seq = 1;
    const id = () => `id-${seq++}`;

    const withExercises = (plan: Plan) => ({
        id: plan.id,
        memberId: plan.memberId,
        dayOfWeek: plan.dayOfWeek,
        name: plan.name,
        exercises: exercises
            .filter((item) => item.workoutPlanId === plan.id)
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map(({ id: exerciseId, name, sets, reps, notes, sortOrder }) => ({
                id: exerciseId,
                name,
                sets,
                reps,
                notes,
                sortOrder,
            })),
    });

    const db: WorkoutDb = {
        member: {
            async findFirst(args) {
                const where = (args as { where: { id: string; organizationId: string } }).where;
                const found = members.find((item) => item.id === where.id && item.organizationId === where.organizationId);
                return found ? { id: found.id, name: found.name, phone: found.phone } : null;
            },
        },
        organization: {
            async findFirst(args) {
                const where = (args as { where: { id: string } }).where;
                return where.id === ORG ? { name: 'Academia Teste' } : null;
            },
        },
        gymWorkoutPlan: {
            async findMany(args) {
                const where = (args as { where: { organizationId: string; memberId: string } }).where;
                return plans
                    .filter((plan) => plan.organizationId === where.organizationId && plan.memberId === where.memberId)
                    .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
                    .map(withExercises);
            },
            async findFirst(args) {
                const where = (args as { where: { id: string; organizationId: string } }).where;
                const plan = plans.find((item) => item.id === where.id && item.organizationId === where.organizationId);
                return plan ? withExercises(plan) : null;
            },
            async create(args) {
                const data = (args as {
                    data: {
                        organizationId: string;
                        memberId: string;
                        dayOfWeek: number;
                        name: string;
                        exercises?: { create: Array<Omit<Exercise, 'id' | 'workoutPlanId'>> };
                    };
                }).data;
                if (plans.some((plan) => plan.memberId === data.memberId && plan.dayOfWeek === data.dayOfWeek)) {
                    throw { code: 'P2002', meta: { target: ['memberId', 'dayOfWeek'] } };
                }
                const plan: Plan = {
                    id: id(),
                    organizationId: data.organizationId,
                    memberId: data.memberId,
                    dayOfWeek: data.dayOfWeek,
                    name: data.name,
                };
                plans.push(plan);
                for (const exercise of data.exercises?.create ?? []) {
                    exercises.push({ ...exercise, id: id(), workoutPlanId: plan.id });
                }
                return withExercises(plan);
            },
            async update(args) {
                const { where, data } = args as {
                    where: { id: string };
                    data: {
                        dayOfWeek?: number;
                        name?: string;
                        exercises?: { create: Array<Omit<Exercise, 'id' | 'workoutPlanId'>> };
                    };
                };
                const plan = plans.find((item) => item.id === where.id);
                if (!plan) throw new Error('missing');
                if (data.dayOfWeek !== undefined) {
                    if (plans.some((item) => item.id !== plan.id && item.memberId === plan.memberId && item.dayOfWeek === data.dayOfWeek)) {
                        throw { code: 'P2002', meta: { target: ['dayOfWeek'] } };
                    }
                    plan.dayOfWeek = data.dayOfWeek;
                }
                if (data.name !== undefined) plan.name = data.name;
                for (const exercise of data.exercises?.create ?? []) {
                    exercises.push({ ...exercise, id: id(), workoutPlanId: plan.id });
                }
                return withExercises(plan);
            },
            async delete(args) {
                const where = (args as { where: { id: string } }).where;
                const index = plans.findIndex((plan) => plan.id === where.id);
                if (index >= 0) plans.splice(index, 1);
                return {};
            },
        },
        gymWorkoutExercise: {
            async findFirst(args) {
                const where = (args as { where: { id: string; organizationId: string } }).where;
                return exercises.find((item) => item.id === where.id && item.organizationId === where.organizationId) ?? null;
            },
            async create(args) {
                const data = (args as { data: Omit<Exercise, 'id'> }).data;
                const exercise = { ...data, id: id() };
                exercises.push(exercise);
                return exercise;
            },
            async update(args) {
                const { where, data } = args as { where: { id: string }; data: Partial<Exercise> };
                const exercise = exercises.find((item) => item.id === where.id);
                if (!exercise) throw new Error('missing');
                Object.assign(exercise, data);
                return exercise;
            },
            async delete(args) {
                const where = (args as { where: { id: string } }).where;
                const index = exercises.findIndex((item) => item.id === where.id);
                if (index >= 0) exercises.splice(index, 1);
                return {};
            },
            async deleteMany(args) {
                const where = (args as { where: { organizationId: string; workoutPlanId: string } }).where;
                for (let i = exercises.length - 1; i >= 0; i--) {
                    const item = exercises[i];
                    if (item && item.organizationId === where.organizationId && item.workoutPlanId === where.workoutPlanId) {
                        exercises.splice(i, 1);
                    }
                }
                return {};
            },
            async count(args) {
                const where = (args as { where: { organizationId: string; workoutPlanId: string } }).where;
                return exercises.filter(
                    (item) => item.organizationId === where.organizationId && item.workoutPlanId === where.workoutPlanId
                ).length;
            },
        },
        async $transaction(fn) {
            return fn(db);
        },
    };
    return db;
}

test('cadastra, lista, edita e remove treino e exercícios do aluno', async () => {
    const service = new GymWorkoutService(createFakeDb());

    const created = await service.create(ORG, MEMBER, {
        dayOfWeek: 0,
        name: 'Treino A - Peito e Costas',
        exercises: [{ name: 'Supino', sets: '3', reps: '12', notes: 'carga leve' }],
    });
    assert.equal(created.workout.dayOfWeek, 0);
    assert.equal(created.workout.exercises.length, 1);

    const listed = await service.list(ORG, MEMBER);
    assert.equal(listed.workouts.length, 1);
    assert.equal(listed.workouts[0]?.name, 'Treino A - Peito e Costas');

    await assert.rejects(
        () => service.create(ORG, MEMBER, { dayOfWeek: 0, name: 'Outro' }),
        (error: unknown) => error instanceof GymError && error.status === 409
    );

    const updated = await service.update(ORG, created.workout.id, {
        name: 'Treino A',
        exercises: [
            { name: 'Supino', sets: '4', reps: '10', notes: null },
            { name: 'Remada', sets: '3', reps: '12', notes: null },
        ],
    });
    assert.equal(updated.workout.name, 'Treino A');
    assert.equal(updated.workout.exercises.length, 2);

    const added = await service.addExercise(ORG, created.workout.id, {
        name: 'Crucifixo',
        sets: '3',
        reps: '15',
        notes: null,
    });
    assert.equal(added.exercise.name, 'Crucifixo');

    const edited = await service.updateExercise(ORG, added.exercise.id, { reps: '12' });
    assert.equal(edited.exercise.reps, '12');

    await service.removeExercise(ORG, added.exercise.id);
    const afterRemoveExercise = await service.list(ORG, MEMBER);
    assert.equal(afterRemoveExercise.workouts[0]?.exercises.length, 2);

    await service.remove(ORG, created.workout.id);
    const empty = await service.list(ORG, MEMBER);
    assert.equal(empty.workouts.length, 0);
});

test('não mostra treino de aluno de outra academia', async () => {
    const service = new GymWorkoutService(createFakeDb());
    await assert.rejects(
        () => service.list(ORG, 'member-other'),
        (error: unknown) => error instanceof GymError && error.status === 404
    );
});

test('schema recusa dia da semana fora de 0 a 6', () => {
    const parsed = createGymWorkoutSchema.safeParse({ body: { dayOfWeek: 7, name: 'Treino A' } });
    assert.equal(parsed.success, false);
});

test('PDF da semana contém o aluno, o treino e o exercício', async () => {
    const text = workoutWeekText({
        memberName: 'Ana Beatriz',
        gymName: 'Academia Teste',
        plans: [
            {
                dayOfWeek: 0,
                name: 'Treino A - Peito',
                exercises: [{ name: 'Supino', sets: '3', reps: '12', notes: null }],
            },
        ],
    });
    assert.match(text, /Ana Beatriz/);
    assert.match(text, /Treino A - Peito/);
    assert.match(text, /Supino/);
    assert.match(text, /Terça-feira: descanso/);

    const pdf = await buildWorkoutPdf({
        memberName: 'Ana Beatriz',
        gymName: 'Academia Teste',
        plans: [
            {
                dayOfWeek: 0,
                name: 'Treino A - Peito',
                exercises: [{ id: 'e1', name: 'Supino', sets: '3', reps: '12', notes: null, sortOrder: 0 }],
            },
        ],
    });
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    // O pdfkit grava o texto em hexadecimal dentro do PDF.
    const decoded = [...pdf.toString('latin1').matchAll(/<([0-9a-fA-F]+)>/g)]
        .map((match) => Buffer.from(match[1] ?? '', 'hex').toString('latin1'))
        .join('');
    assert.match(decoded, /Ana Beatriz/);
    assert.match(decoded, /Supino/);
    assert.match(decoded, /Treino A - Peito/);
});

test('pdfkit carrega em CommonJS sem require de módulo ES', () => {
    // A Vercel desliga require(esm). O pdfkit 0.21 puxa fontkit 3, que é só ESM, e derruba a função inteira.
    const result = spawnSync(
        process.execPath,
        ['--no-experimental-require-module', '-e', "const PDFDocument = require('pdfkit'); if (typeof PDFDocument !== 'function') process.exit(2);"],
        { encoding: 'utf8' }
    );
    assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('serviço gera PDF e prepara o link do WhatsApp', async () => {
    const service = new GymWorkoutService(createFakeDb());
    await service.create(ORG, MEMBER, {
        dayOfWeek: 2,
        name: 'Treino B',
        exercises: [{ name: 'Agachamento', sets: '4', reps: '8', notes: null }],
    });
    const pdf = await service.pdf(ORG, MEMBER);
    assert.equal(pdf.buffer.subarray(0, 4).toString(), '%PDF');
    assert.match(pdf.fileName, /treino-semana-ana-beatriz\.pdf/);

    const handoff = await service.whatsappHandoff(ORG, MEMBER);
    assert.equal(handoff.delivery, 'manual-attach');
    assert.match(handoff.whatsappUrl, /^https:\/\/wa\.me\/5511988887777\?text=/);
    assert.match(handoff.message, /Agachamento/);
    assert.equal(Buffer.from(handoff.pdfBase64, 'base64').subarray(0, 4).toString(), '%PDF');
});

test('link do WhatsApp usa o telefone com DDI 55', () => {
    assert.equal(whatsappTextUrl('11988887777', 'oi'), 'https://wa.me/5511988887777?text=oi');
});
