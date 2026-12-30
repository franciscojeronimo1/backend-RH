import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CheckThrottle, RECONCILE_GRACE_MS, isReconcilable, runInBatches } from '../src/services/gym/pix/pixReconcile';

test('só confere Pix pendente dentro da janela', () => {
    const now = Date.now();
    const p = { status: 'PENDING', externalPaymentId: 'ORD1', pixStatus: 'pending', pixExpiresAt: new Date(now) };
    assert.equal(isReconcilable(p, now), true);
    assert.equal(isReconcilable(p, now + RECONCILE_GRACE_MS + 1), false);
    assert.equal(isReconcilable({ ...p, status: 'PAID' }, now), false);
    assert.equal(isReconcilable({ ...p, pixStatus: 'cancelled' }, now), false);
    assert.equal(isReconcilable({ ...p, externalPaymentId: null }, now), false);
});

test('limita conferências repetidas do mesmo aluno', () => {
    const t = new CheckThrottle(1000);
    assert.equal(t.allow('a', 0), true);
    assert.equal(t.allow('a', 500), false);
    assert.equal(t.allow('b', 500), true);
    assert.equal(t.allow('a', 1000), true);
});

test('processa em lotes e respeita o prazo', async () => {
    const done: number[] = [];
    await runInBatches([1, 2, 3], { size: 2, deadline: Date.now() + 5000 }, async (n) => void done.push(n));
    assert.deepEqual(done, [1, 2, 3]);
    await runInBatches([4], { size: 2, deadline: Date.now() - 1 }, async (n) => void done.push(n));
    assert.equal(done.length, 3);
});
