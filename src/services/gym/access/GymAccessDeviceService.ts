import { CredentialType, DeviceBrand, DeviceConnection, DeviceMode } from '../../../../generated/prisma/enums';
import { prismaClient } from '../../../config/prismaClient';
import { GymError } from '../GymError';
import { generateAgentToken, hashAgentToken } from './accessAgentToken';

export interface UpsertDeviceInput {
    name: string;
    brand?: DeviceBrand;
    model?: string | null;
    connection?: DeviceConnection;
    host?: string | null;
    port?: number | null;
    ipAddress?: string | null;
    mode?: DeviceMode;
    supportedCredentialTypes?: CredentialType[];
    active?: boolean;
}

class GymAccessDeviceService {
    async list(organizationId: string) {
        const devices = await prismaClient.accessDevice.findMany({
            where: { organizationId },
            orderBy: { name: 'asc' },
            select: {
                id: true,
                name: true,
                brand: true,
                model: true,
                connection: true,
                host: true,
                port: true,
                ipAddress: true,
                mode: true,
                supportedCredentialTypes: true,
                active: true,
                lastSeenAt: true,
                createdAt: true,
                updatedAt: true,
                apiKeyHash: true,
            },
        });
        const now = Date.now();
        return devices.map(({ apiKeyHash, ...d }) => ({
            ...d,
            agentConfigured: !!apiKeyHash,
            online: d.lastSeenAt ? now - d.lastSeenAt.getTime() < 120_000 : false,
        }));
    }

    async create(organizationId: string, input: UpsertDeviceInput) {
        const { token, hash } = generateAgentToken();
        const host = input.host?.trim() || input.ipAddress?.trim() || null;
        const device = await prismaClient.accessDevice.create({
            data: {
                organizationId,
                name: input.name.trim(),
                brand: input.brand ?? 'TOPDATA',
                model: input.model ?? null,
                connection: input.connection ?? 'TCP',
                host,
                port: input.port ?? 3570,
                ipAddress: host,
                mode: input.mode ?? 'ONLINE',
                supportedCredentialTypes: input.supportedCredentialTypes ?? ['PASSWORD', 'CARD', 'FINGERPRINT'],
                active: input.active ?? true,
                apiKeyHash: hash,
            },
            select: { id: true, name: true, brand: true, host: true, port: true, mode: true, active: true },
        });
        return { device, agentToken: token };
    }

    async update(organizationId: string, id: string, input: Partial<UpsertDeviceInput>) {
        const found = await prismaClient.accessDevice.findFirst({ where: { id, organizationId } });
        if (!found) throw new GymError('Equipamento não encontrado', 404);
        const host = input.host !== undefined ? input.host : input.ipAddress !== undefined ? input.ipAddress : undefined;
        return prismaClient.accessDevice.update({
            where: { id },
            data: {
                ...(input.name !== undefined ? { name: input.name.trim() } : {}),
                ...(input.brand !== undefined ? { brand: input.brand } : {}),
                ...(input.model !== undefined ? { model: input.model } : {}),
                ...(input.connection !== undefined ? { connection: input.connection } : {}),
                ...(host !== undefined ? { host, ipAddress: host } : {}),
                ...(input.port !== undefined ? { port: input.port } : {}),
                ...(input.mode !== undefined ? { mode: input.mode } : {}),
                ...(input.supportedCredentialTypes !== undefined
                    ? { supportedCredentialTypes: input.supportedCredentialTypes }
                    : {}),
                ...(input.active !== undefined ? { active: input.active } : {}),
            },
        });
    }

    async rotateToken(organizationId: string, id: string) {
        const found = await prismaClient.accessDevice.findFirst({ where: { id, organizationId } });
        if (!found) throw new GymError('Equipamento não encontrado', 404);
        const { token, hash } = generateAgentToken();
        await prismaClient.accessDevice.update({ where: { id }, data: { apiKeyHash: hash } });
        return { agentToken: token };
    }

    async remove(organizationId: string, id: string) {
        const found = await prismaClient.accessDevice.findFirst({ where: { id, organizationId } });
        if (!found) throw new GymError('Equipamento não encontrado', 404);
        await prismaClient.accessDevice.delete({ where: { id } });
        return { deleted: true };
    }

    async resolveByToken(token: string) {
        const hash = hashAgentToken(token);
        const device = await prismaClient.accessDevice.findFirst({
            where: { apiKeyHash: hash, active: true, organization: { disabledAt: null } },
        });
        if (!device) throw new GymError('Token do agente inválido', 401, 'INVALID_AGENT_TOKEN');
        return device;
    }

    async heartbeat(organizationId: string, deviceId: string) {
        await prismaClient.accessDevice.updateMany({
            where: { id: deviceId, organizationId },
            data: { lastSeenAt: new Date() },
        });
    }
}

export { GymAccessDeviceService };