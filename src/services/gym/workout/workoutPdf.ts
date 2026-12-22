import PDFDocument from 'pdfkit';
import { workoutWeekLines, type WorkoutPlanView } from './workoutRules';

export interface WorkoutPdfInput {
    memberName: string;
    gymName: string;
    plans: Array<Pick<WorkoutPlanView, 'dayOfWeek' | 'name' | 'exercises'>>;
}

/** Gera o PDF em memória. Na Vercel o disco é temporário, então o arquivo não é salvo. */
export function buildWorkoutPdf(input: WorkoutPdfInput): Promise<Buffer> {
    const lines = workoutWeekLines(input);
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ margin: 48, compress: false, info: { Title: `Treino da semana - ${input.memberName}` } });
        const chunks: Buffer[] = [];
        doc.on('data', (chunk: Buffer) => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        doc.font('Helvetica-Bold').fontSize(18).text(lines[0] ?? 'Treino da semana');
        doc.moveDown(0.4);
        doc.font('Helvetica').fontSize(12);
        doc.text(lines[1] ?? '');
        doc.text(lines[2] ?? '');
        doc.moveDown(0.8);

        for (const line of lines.slice(4)) {
            if (line === '') {
                doc.moveDown(0.4);
                continue;
            }
            if (line.startsWith('- ')) {
                doc.font('Helvetica').fontSize(11).text(line, { indent: 12 });
            } else {
                doc.font('Helvetica-Bold').fontSize(13).text(line);
            }
        }
        doc.end();
    });
}
