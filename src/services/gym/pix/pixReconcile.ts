/** Continua conferindo por 2 dias depois do vencimento, para a rotina diária alcançar quem pagou no fim do prazo. */
export const RECONCILE_GRACE_MS = 2 * 24 * 60 * 60 * 1000;

export function isReconcilable(
    p: { status: string; externalPaymentId: string | null; pixStatus: string | null; pixExpiresAt: Date | null },
    now = Date.now()
): boolean {
    return (
        p.status === 'PENDING' &&
        !!p.externalPaymentId &&
        p.pixStatus === 'pending' &&
        !!p.pixExpiresAt &&
        p.pixExpiresAt.getTime() >= now - RECONCILE_GRACE_MS
    );
}

/** Evita consultar o mesmo Pix várias vezes seguidas quando a ficha recarrega. */
export class CheckThrottle {
    private last = new Map<string, number>();
    constructor(private intervalMs: number) {}

    allow(key: string, now = Date.now()): boolean {
        const previous = this.last.get(key);
        if (previous !== undefined && now - previous < this.intervalMs) return false;
        if (this.last.size > 1000) {
            for (const [k, at] of this.last) if (now - at >= this.intervalMs) this.last.delete(k);
        }
        this.last.set(key, now);
        return true;
    }
}

/** Processa em grupos paralelos e para de iniciar novos grupos quando o tempo acaba. */
export async function runInBatches<T>(
    items: T[],
    options: { size: number; deadline: number },
    worker: (item: T) => Promise<void>
): Promise<void> {
    for (let i = 0; i < items.length && Date.now() < options.deadline; i += options.size) {
        await Promise.all(items.slice(i, i + options.size).map(worker));
    }
}
