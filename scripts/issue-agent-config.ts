/**
 * Gera D:\programas\access-agent\config.json com token novo para o 1º equipamento GYM.
 * Uso: npx tsx scripts/issue-agent-config.ts
 */
import 'dotenv/config';
import { writeFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { prismaClient } from '../src/config/prismaClient';
import { GymAccessDeviceService } from '../src/services/gym/access/GymAccessDeviceService';

const OUT = resolve(process.cwd(), '../access-agent/config.json');
const API_URL = process.env.ACCESS_AGENT_API_URL ?? 'http://localhost:3333';

async function main() {
    const org = await prismaClient.organization.findFirst({
        where: { businessType: 'GYM' },
        select: { id: true, name: true },
    });
    if (!org) throw new Error('Nenhuma organização GYM');

    let device = await prismaClient.accessDevice.findFirst({
        where: { organizationId: org.id, active: true },
    });

    let agentToken: string;
    if (device) {
        const rotated = await new GymAccessDeviceService().rotateToken(org.id, device.id);
        agentToken = rotated.agentToken;
        console.log('Token novo para equipamento:', device.name);
    } else {
        const created = await new GymAccessDeviceService().create(org.id, {
            name: 'Catraca principal',
            brand: 'TOPDATA',
            host: '192.168.1.150',
            port: 3570,
        });
        device = await prismaClient.accessDevice.findUnique({ where: { id: created.device.id } });
        agentToken = created.agentToken;
        console.log('Equipamento criado:', device?.name);
    }

    const payload = {
        apiUrl: API_URL,
        agentToken,
        device: { brand: 'TOPDATA', host: device?.host ?? '192.168.1.150', port: device?.port ?? 3570 },
        syncIntervalSeconds: 300,
        offlineCachePath: './data/sync-cache.json',
    };

    writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    console.log('Salvo em:', OUT);
    console.log('Organização:', org.name);
    console.log('\nAgora:');
    console.log('  cd D:\\programas\\access-agent');
    console.log('  $env:ACCESS_AGENT_SIMULATE="2345"');
    console.log('  npm run dev');
    await prismaClient.$disconnect();
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});