/** 0 = segunda-feira … 6 = domingo. */
export const WORKOUT_DAY_LABELS = [
    'Segunda-feira',
    'Terça-feira',
    'Quarta-feira',
    'Quinta-feira',
    'Sexta-feira',
    'Sábado',
    'Domingo',
] as const;

export interface WorkoutExerciseInput {
    name: string;
    sets: string;
    reps: string;
    notes?: string | null;
}

export interface WorkoutExerciseView {
    id: string;
    name: string;
    sets: string;
    reps: string;
    notes: string | null;
    sortOrder: number;
}

export interface WorkoutPlanView {
    id: string;
    memberId: string;
    dayOfWeek: number;
    name: string;
    exercises: WorkoutExerciseView[];
}

export function dayLabel(dayOfWeek: number): string {
    return WORKOUT_DAY_LABELS[dayOfWeek] ?? `Dia ${dayOfWeek}`;
}

export function assertDayOfWeek(dayOfWeek: number): void {
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
        throw new Error('Dia da semana deve ser de 0 (segunda) a 6 (domingo)');
    }
}

export function slugFileName(name: string): string {
    const slug = name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
    return slug || 'aluno';
}

/** Texto da semana, usado no PDF e na mensagem do WhatsApp. */
export function workoutWeekLines(input: {
    memberName: string;
    gymName: string;
    plans: Array<{ dayOfWeek: number; name: string; exercises: Array<{ name: string; sets: string; reps: string; notes: string | null }> }>;
}): string[] {
    const byDay = new Map(input.plans.map((plan) => [plan.dayOfWeek, plan]));
    const lines = [`Treino da semana`, `Aluno: ${input.memberName}`, `Academia: ${input.gymName}`, ''];
    for (let day = 0; day <= 6; day++) {
        const plan = byDay.get(day);
        if (!plan) {
            lines.push(`${dayLabel(day)}: descanso`);
            lines.push('');
            continue;
        }
        lines.push(`${dayLabel(day)}: ${plan.name}`);
        if (plan.exercises.length === 0) {
            lines.push('- Sem exercícios cadastrados');
        }
        for (const exercise of plan.exercises) {
            const note = exercise.notes ? ` | ${exercise.notes}` : '';
            lines.push(`- ${exercise.name} | ${exercise.sets} séries | ${exercise.reps} reps${note}`);
        }
        lines.push('');
    }
    return lines;
}

export function workoutWeekText(input: Parameters<typeof workoutWeekLines>[0]): string {
    return workoutWeekLines(input).join('\n').trim();
}

/** Link do WhatsApp já usado no sistema: abre a conversa com o texto. O PDF é anexado depois. */
export function whatsappTextUrl(phone: string | null | undefined, text: string): string {
    const digits = (phone ?? '').replace(/\D/g, '');
    if (digits.length < 10) return `https://wa.me/?text=${encodeURIComponent(text)}`;
    const full = digits.startsWith('55') && digits.length > 11 ? digits : `55${digits}`;
    return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

export function workoutWhatsappMessage(memberName: string, weekText: string): string {
    const first = memberName.trim().split(/\s+/)[0] || memberName;
    return `Oi ${first}! Segue o treino da semana.\n\n${weekText}\n\nO PDF do treino vai em anexo nesta conversa.`;
}
