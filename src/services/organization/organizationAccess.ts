import { prismaClient } from '../../config/prismaClient';

export const ORGANIZATION_DISABLED_MESSAGE = 'O acesso desta empresa está desativado. Fale com o suporte.';
export class OrganizationDisabledError extends Error {
    constructor() {
        super(ORGANIZATION_DISABLED_MESSAGE);
        this.name = 'OrganizationDisabledError';
    }
}

const ACCESS_INTERVAL_MS = 60 * 60 * 1000;

export function shouldRecordAccess(lastAccessAt: Date | null, now = Date.now()): boolean {
    return !lastAccessAt || now - lastAccessAt.getTime() >= ACCESS_INTERVAL_MS;
}

/** Registra o uso sem atrapalhar a requisição se a gravação falhar. */
export async function recordAccess(organizationId: string, lastAccessAt: Date | null): Promise<void> {
    if (!shouldRecordAccess(lastAccessAt)) return;
    try {
        // SQL direto para não alterar o updatedAt da empresa.
        await prismaClient.$executeRaw`
            UPDATE "Organization" SET "lastAccessAt" = (now() AT TIME ZONE 'UTC') WHERE id = ${organizationId}`;
    } catch (error) {
        console.error('[access] Falha ao registrar último acesso:', error instanceof Error ? error.message : error);
    }
}
