import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TEMPLATES, templateToStore, billingMessage, currentStage, daysBetween } from '../src/services/gym/billing/billingRules';
import { billingMarkSchema, billingSettingsSchema } from '../src/schemas/billingSchema';

const stages = [-3, 0, 3];

test('etapa atual da cobrança', () => {
    assert.equal(currentStage(stages, -4, null), null);
    assert.equal(currentStage(stages, -3, null), -3);
    assert.equal(currentStage(stages, -1, -3), null);
    assert.equal(currentStage(stages, 0, -3), 0);
    assert.equal(currentStage(stages, 5, null), 3);
    assert.equal(currentStage(stages, 10, null), 3);
    assert.equal(currentStage(stages, 11, null), null);
    assert.equal(currentStage([], 0, null), null);
    assert.equal(daysBetween('2026-12-30', '2027-01-02'), 3);
});

test('mensagem de cobrança', () => {
    const base = { memberName: 'Ana Souza', gymName: 'Fit', dueYmd: '2026-12-20', amount: 100 };
    assert.match(billingMessage({ ...base, kind: 'PAYMENT', offset: 2 }), /Oi Ana!.*venceu em 20\/12\/2026.*desconsiderar/);
    assert.match(billingMessage({ ...base, kind: 'PLAN', offset: -1, amount: null }), /plano vence amanhã/);
});

test('validação da fila', () => {
    const body = { enabled: true, includePix: true, includePlans: true, stages: [] };
    assert.equal(billingSettingsSchema.safeParse({ body }).success, false);
    assert.equal(billingMarkSchema.safeParse({ body: { key: 'x:1', stage: 0, outcome: 'SENT' } }).success, false);
});

test('texto personalizado do lembrete', () => {
    const templates = { ...DEFAULT_TEMPLATES, overdue: '{nome}, pague {valor} ({data})', plan: 'Plano {plano} {vencimento}' };
    const base = { memberName: '{valor} Souza', gymName: 'Fit', dueYmd: '2026-12-20', amount: 100, templates };
    assert.match(billingMessage({ ...base, kind: 'PAYMENT', offset: 2 }), /^\{valor\}, pague R\$.100,00 \(20\/12\/2026\)$/);
    assert.equal(billingMessage({ ...base, kind: 'PLAN', offset: 0, planName: 'Mensal' }), 'Plano Mensal vence hoje');
    assert.equal(templateToStore('plan', '  '), null);
    assert.equal(templateToStore('plan', DEFAULT_TEMPLATES.plan), null);

    const ok = (overdue: string) => billingSettingsSchema.safeParse({
        body: { enabled: true, includePix: true, includePlans: true, stages: [0], templates: { ...DEFAULT_TEMPLATES, overdue } },
    }).success;
    assert.equal(ok('Oi {nome}'), true);
    assert.equal(ok('Oi {nmoe}'), false);
    assert.equal(ok('Oi {plano}'), false);
    assert.equal(ok('a'.repeat(601)), false);
});
