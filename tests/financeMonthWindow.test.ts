import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GymError } from '../src/services/gym/GymError';
import { financeMonthWindow, parseFinanceListQuery, parseFinancePaymentKind } from '../src/services/gym/financeMonthWindow';

test('mês inválido é recusado', () => {
    assert.throws(() => financeMonthWindow('2026-13', '2026-12-27'), GymError);
    assert.throws(() => financeMonthWindow('dezembro', '2026-12-27'), GymError);
});

test('lista aceita só os três totais do financeiro', () => {
    assert.equal(parseFinancePaymentKind('paid'), 'paid');
    assert.equal(parseFinancePaymentKind('open'), 'open');
    assert.equal(parseFinancePaymentKind('overdue'), 'overdue');
    assert.throws(() => parseFinancePaymentKind('expenses'), GymError);
});

test('no mês atual, a vencer começa hoje', () => {
    const window = financeMonthWindow('2026-12', '2026-12-27');
    assert.equal(window.openActive, true);
    assert.equal(window.openDueFrom.toISOString().slice(0, 10), '2026-12-27');
    assert.equal(window.monthEnd.toISOString().slice(0, 10), '2026-12-31');
});

test('mês passado não tem mensalidade ainda no prazo', () => {
    const window = financeMonthWindow('2026-11', '2026-12-27');
    assert.equal(window.openActive, false);
});

test('lista usa página 1 e 30 itens quando o pedido vem vazio ou inválido', () => {
    assert.deepEqual(parseFinanceListQuery({}), { page: 1, limit: 30, q: '' });
    assert.deepEqual(parseFinanceListQuery({ page: '0', limit: '999', q: '  Ana  ' }), {
        page: 1,
        limit: 50,
        q: 'Ana',
    });
    assert.deepEqual(parseFinanceListQuery({ page: '2', limit: '30', q: 'pedro' }), {
        page: 2,
        limit: 30,
        q: 'pedro',
    });
});

test('mês futuro conta o mês inteiro como ainda no prazo', () => {
    const window = financeMonthWindow('2027-01', '2026-12-27');
    assert.equal(window.openActive, true);
    assert.equal(window.openDueFrom.toISOString().slice(0, 10), '2027-01-01');
    assert.equal(window.monthEnd.toISOString().slice(0, 10), '2027-01-31');
});
