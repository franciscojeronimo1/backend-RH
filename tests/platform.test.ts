import './helpers/noDbEnv';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { passwordChangeData } from '../src/services/auth/passwordChange';
import { canDeleteUser, canManageUser } from '../src/services/user/userAccess';
import { confirmsName, hasLiveStripeSubscription } from '../src/services/platform/clientRules';
import { shouldRecordAccess } from '../src/services/organization/organizationAccess';
import { isSessionCurrent } from '../src/utils/generateToken';
import {
    base32Encode,
    openTotpSecret,
    sealTotpSecret,
    signPlatformSession,
    totpCode,
    totpStep,
    verifyPlatformSession,
    verifyTotp,
} from '../src/services/platform/platformCrypto';
import { inviteStatus } from '../src/services/platform/PlatformClientService';
import { createPlatformClientSchema, platformSetupFinishSchema } from '../src/schemas/platformSchema';

process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.PLATFORM_SECRET;

const admin = { id: 'a', role: 'ADMIN', organizationId: 'org1', createdById: null };
const staff = { id: 's', role: 'STAFF', organizationId: 'org1', createdById: 'a' };
const other = { id: 'o', role: 'ADMIN', organizationId: 'org2', createdById: null };

test('usuários: ADMIN não alcança outra empresa', () => {
    assert.equal(canManageUser(admin, other), false);
    assert.equal(canDeleteUser(admin, other), false);
    assert.equal(canManageUser(admin, { ...staff, organizationId: 'org2' }), false);
});

test('usuários: regras dentro da mesma empresa', () => {
    assert.equal(canManageUser(admin, staff), true);
    assert.equal(canDeleteUser(admin, staff), true);
    assert.equal(canDeleteUser(admin, admin), false);
    assert.equal(canManageUser(staff, staff), true);
    assert.equal(canManageUser(staff, admin), false);
    assert.equal(canManageUser(admin, { ...staff, createdById: 'x' }), false);
    assert.equal(canManageUser({ ...admin, role: 'STAFF' }, staff), false);
});

test('sessão de cliente cai quando a versão muda', () => {
    assert.equal(isSessionCurrent(undefined, 0), true);
    assert.equal(isSessionCurrent(undefined, 1), false);
    assert.equal(isSessionCurrent(1, 1), true);
    assert.equal(isSessionCurrent(1, 2), false);
});

test('troca de senha sempre aumenta a versão da sessão', async () => {
    const data = await passwordChangeData('nova-senha');
    assert.deepEqual(data.sessionVersion, { increment: 1 });
    assert.ok(await bcrypt.compare('nova-senha', data.password));
});

test('regras de exclusão e último acesso', () => {
    assert.equal(hasLiveStripeSubscription(null), false);
    assert.equal(hasLiveStripeSubscription({ stripeSubscriptionId: null, status: 'ACTIVE' }), false);
    assert.equal(hasLiveStripeSubscription({ stripeSubscriptionId: 'sub_1', status: 'EXPIRED' }), true);
    assert.equal(hasLiveStripeSubscription({ stripeSubscriptionId: 'sub_1', status: 'CANCELLED' }), false);
    assert.equal(confirmsName(' Loja ', 'Loja'), true);
    assert.equal(confirmsName('loja', 'Loja'), false);
    const now = Date.now();
    assert.equal(shouldRecordAccess(null, now), true);
    assert.equal(shouldRecordAccess(new Date(now - 60_000), now), false);
    assert.equal(shouldRecordAccess(new Date(now - 3_600_000), now), true);
});

// Vetor oficial da RFC 6238 (SHA-1), últimos 6 dígitos.
const secret = base32Encode(Buffer.from('12345678901234567890'));

test('TOTP segue a RFC 6238', () => {
    assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    assert.equal(totpCode(secret, totpStep(59_000)), '287082');
    assert.equal(totpCode(secret, totpStep(1111111109_000)), '081804');
});

test('TOTP aceita pequena diferença de relógio e recusa reuso', () => {
    const now = 1_800_000_000_000;
    const step = totpStep(now);
    assert.equal(verifyTotp(secret, totpCode(secret, step), null, now), step);
    assert.equal(verifyTotp(secret, totpCode(secret, step - 1), null, now), step - 1);
    assert.equal(verifyTotp(secret, totpCode(secret, step), step, now), null);
    assert.equal(verifyTotp(secret, totpCode(secret, step - 5), null, now), null);
    assert.equal(verifyTotp(secret, 'abc', null, now), null);
});

test('sessão do painel é isolada da sessão de clientes', () => {
    const token = signPlatformSession('adm', 3);
    assert.deepEqual(verifyPlatformSession(token), { adminId: 'adm', version: 3 });
    assert.throws(() => jwt.verify(token, 'segredo-de-teste'));
    const clientToken = jwt.sign({ id: 'adm', role: 'ADMIN', ver: 3 }, 'segredo-de-teste', {
        subject: 'adm',
        audience: 'cgs-platform',
    });
    assert.equal(verifyPlatformSession(clientToken), null);
});

test('segredo 2FA fica criptografado', () => {
    const sealed = sealTotpSecret(secret);
    assert.ok(!sealed.includes(secret));
    assert.equal(openTotpSecret(sealed), secret);
});

test('status do convite', () => {
    const now = Date.now();
    assert.equal(inviteStatus(null, now), 'ACTIVE');
    assert.equal(inviteStatus({ expiresAt: new Date(now + 1000), sentAt: null }, now), 'NOT_SENT');
    assert.equal(inviteStatus({ expiresAt: new Date(now + 1000), sentAt: new Date(now) }, now), 'PENDING');
    assert.equal(inviteStatus({ expiresAt: new Date(now - 1000), sentAt: new Date(now) }, now), 'EXPIRED');
});

test('validações do painel', () => {
    const body = { organizationName: ' Academia X ', ownerName: 'Maria', ownerEmail: ' m@x.com ', businessType: 'GYM', billing: 'MANUAL' };
    const parsed = createPlatformClientSchema.parse({ body }).body;
    assert.equal(parsed.organizationName, 'Academia X');
    assert.equal(parsed.ownerEmail, 'm@x.com');
    assert.equal(createPlatformClientSchema.safeParse({ body: { ...body, businessType: 'X' } }).success, false);
    const setup = { token: 'x'.repeat(40), password: 'curta', code: '123456' };
    assert.equal(platformSetupFinishSchema.safeParse({ body: setup }).success, false);
});
