/**
 * Sobe o backend em watch garantindo que o processo do servidor use os certificados do sistema.
 * O `tsx watch` abre um processo filho: a flag na linha do pai não chega nele.
 * Sem isso, no Windows o Node falha o HTTPS do Mercado Pago com UNABLE_TO_VERIFY_LEAF_SIGNATURE.
 */
import { spawn } from 'node:child_process';

const flag = '--use-system-ca';
const current = process.env.NODE_OPTIONS ?? '';
const env = {
    ...process.env,
    NODE_OPTIONS: current.includes(flag) ? current : `${current} ${flag}`.trim(),
};

const child = spawn(process.execPath, ['./node_modules/tsx/dist/cli.mjs', 'watch', 'src/server.ts'], {
    stdio: 'inherit',
    env,
    cwd: process.cwd(),
});

const stop = (signal) => {
    if (!child.killed) child.kill(signal);
};
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

child.on('exit', (code, signal) => {
    if (signal) process.exit(1);
    process.exit(code ?? 1);
});
