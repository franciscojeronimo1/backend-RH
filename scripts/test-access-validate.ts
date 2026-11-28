/**
 * Teste local do fluxo catraca (sem hardware).
 * Uso: npx tsx scripts/test-access-validate.ts [senha6digitos]
 */
import 'dotenv/config';
import { prismaClient } from '../src/config/prismaClient';
import { GymAccessDeviceService } from '../src/services/gym/access/GymAccessDeviceService';
import { GymAccessValidateService } from '../src/services/gym/access/GymAccessValidateService';
import { hashAgentToken } from '../src/services/gym/access/accessAgentToken';

const password = process.argv[2]?.replace(/\D/g, '') || '';

async function main() {
    const org = await prismaClient.organization.findFirst({
        where: { businessType: 'GYM' },
        select: { id: true, name: true },
    });
    if (!org) {
        console.error('Nenhuma organização GYM no banco.');
        process.exit(1);
    }

    let device = await prismaClient.accessDevice.findFirst({
        where: { organizationId: org.id, active: true },
    });

    let agentToken: string | null = null;
    if (!device) {
        const created = await new GymAccessDeviceService().create(org.id, {
            name: 'Teste laboratório',
            brand: 'TOPDATA',
            host: '192.168.1.150',
            port: 3570,
        });
        device = await prismaClient.accessDevice.findUnique({ where: { id: created.device.id } });
        agentToken = created.agentToken;
        console.log('Equipamento de teste criado. Token (guarde se for usar o agent):', agentToken);
    } else {
        console.log('Usando equipamento existente:', device.name, device.id);
    }

    if (!device) throw new Error('Sem device');

    const member = password
        ? await prismaClient.member.findFirst({
              where: { organizationId: org.id, accessCode: password },
              select: { id: true, name: true, accessCode: true, memberStatus: true },
          })
        : await prismaClient.member.findFirst({
              where: { organizationId: org.id, accessCode: { not: null }, memberStatus: { not: 'INACTIVE' } },
              select: { id: true, name: true, accessCode: true, memberStatus: true },
          });

    if (!member?.accessCode) {
        console.error('Nenhum aluno com senha. Passe a senha: npx tsx scripts/test-access-validate.ts 123456');
        process.exit(1);
    }

    console.log('\n--- Organização:', org.name);
    console.log('Aluno:', member.name, '| Senha:', member.accessCode, '| Status:', member.memberStatus);

    const validator = new GymAccessValidateService();
    const result = await validator.validate({
        organizationId: org.id,
        deviceId: device.id,
        credentialType: 'PASSWORD',
        value: member.accessCode,
    });

    console.log('\n--- Resultado (como o agent receberia) ---');
    console.log(JSON.stringify({ allow: result.allow, studentName: result.studentName, message: result.message, denialCode: result.denialCode }, null, 2));

    const recent = await prismaClient.accessEvent.findFirst({
        where: { id: result.eventId },
        select: { result: true, denialCode: true, occurredAt: true, method: true },
    });
    console.log('Evento gravado:', recent);

    // HTTP smoke (se token recém-criado)
    if (agentToken) {
        const res = await fetch('http://localhost:3333/gym/access/validate', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${agentToken}`,
            },
            body: JSON.stringify({ credentialType: 'PASSWORD', value: member.accessCode }),
        });
        const body = await res.json();
        console.log('\n--- HTTP POST /gym/access/validate', res.status, '---');
        console.log(body);
    } else {
        console.log('\n(Para testar HTTP: crie um novo token em Catracas → Novo token, ou apague o device de teste e rode de novo.)');
        console.log('Hash no banco:', device.apiKeyHash ? 'ok' : 'ausente');
        void hashAgentToken; // evita lint se não usar
    }

    await prismaClient.$disconnect();
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});