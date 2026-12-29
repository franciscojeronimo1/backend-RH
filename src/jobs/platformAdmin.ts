/**
 * Cria ou redefine o acesso ao painel do dono da plataforma.
 * Uso:
 *   npm run platform:admin -- --email dono@exemplo.com --name "Seu Nome"
 *   npm run platform:admin -- --email dono@exemplo.com --reset
 */
import 'dotenv/config';
import { parseArgs } from 'util';
import { z } from 'zod';
import { prismaClient, pool } from '../config/prismaClient';
import { frontendUrl } from '../services/platform/inviteEmail';
import { PlatformAuthService } from '../services/platform/PlatformAuthService';

async function main() {
    const { values } = parseArgs({
        options: {
            email: { type: 'string' },
            name: { type: 'string' },
            reset: { type: 'boolean', default: false },
            url: { type: 'string' },
        },
    });
    const email = z.email().safeParse(values.email?.trim());
    if (!email.success) {
        throw new Error('Uso: npm run platform:admin -- --email dono@exemplo.com --name "Seu Nome"');
    }

    const base = (values.url ?? frontendUrl()).replace(/\/+$/, '');
    const token = await new PlatformAuthService().createSetupLink({
        email: email.data,
        name: values.name,
        reset: values.reset,
    });

    console.log('\nAbra este link para criar sua senha e configurar o autenticador.');
    console.log('Ele vale por 1 hora e só pode ser usado uma vez. Não compartilhe.\n');
    console.log(`${base}/plataforma/ativar#token=${token}\n`);
}

main()
    .catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prismaClient.$disconnect();
        await pool.end();
    });
