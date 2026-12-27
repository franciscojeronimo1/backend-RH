import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { APP_TIMEZONE } from '../../utils/dateUtils';
import { ymdToDbDate } from './gymDates';
import { GymError } from './GymError';

dayjs.extend(utc);
dayjs.extend(timezone);

export type FinancePaymentKind = 'paid' | 'open' | 'overdue';

export function parseFinancePaymentKind(raw: string): FinancePaymentKind {
    if (raw === 'paid' || raw === 'open' || raw === 'overdue') return raw;
    throw new GymError('Lista inválida. Use paid, open ou overdue.', 400);
}

export const FINANCE_LIST_PAGE_SIZE = 30;
const FINANCE_LIST_MAX_PAGE_SIZE = 50;

/** Página, tamanho e busca da lista do financeiro. */
export function parseFinanceListQuery(input: { page?: unknown; limit?: unknown; q?: unknown }) {
    const pageRaw = Number.parseInt(String(input.page ?? '1'), 10);
    const limitRaw = Number.parseInt(String(input.limit ?? String(FINANCE_LIST_PAGE_SIZE)), 10);
    const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, FINANCE_LIST_MAX_PAGE_SIZE) : FINANCE_LIST_PAGE_SIZE;
    const q = String(input.q ?? '')
        .trim()
        .slice(0, 80);
    return { page, limit, q };
}

/**
 * Janela do mês do financeiro.
 * Entrou usa a data do pagamento no fuso de São Paulo.
 * A vencer e vencida usam a data de vencimento e o dia de hoje.
 */
export function financeMonthWindow(month: string, todayYmd: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        throw new GymError('Mês inválido. Use YYYY-MM.', 400);
    }
    const startYmd = `${month}-01`;
    const monthEndYmd = dayjs.utc(startYmd).endOf('month').format('YYYY-MM-DD');
    const monthStart = ymdToDbDate(startYmd);
    const monthEnd = ymdToDbDate(monthEndYmd);
    const today = ymdToDbDate(todayYmd);
    const paidStart = dayjs.tz(startYmd, APP_TIMEZONE).startOf('day').toDate();
    const paidEnd = dayjs.tz(monthEndYmd, APP_TIMEZONE).endOf('day').toDate();
    const openDueFrom = today > monthStart ? today : monthStart;
    return {
        startYmd,
        monthEndYmd,
        monthStart,
        monthEnd,
        today,
        paidStart,
        paidEnd,
        openDueFrom,
        openActive: openDueFrom <= monthEnd,
    };
}
