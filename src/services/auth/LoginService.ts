import bcrypt from 'bcrypt';
import { prismaClient } from '../../config/prismaClient';
import { generateToken } from '../../utils/generateToken';
import { OrganizationDisabledError, recordAccess } from '../organization/organizationAccess';

class LoginService {
    async execute(email: string, password: string) {
        const findUser = (value: string) => prismaClient.user.findUnique({
            where: { email: value },
            select: {
                id: true,
                name: true,
                email: true,
                password: true,
                role: true,
                organizationId: true,
                sessionVersion: true,
            },
        });

        // Contas novas são gravadas em minúsculas; contas antigas continuam valendo como foram digitadas.
        const normalized = email.trim().toLowerCase();
        const user = (await findUser(email)) ?? (normalized !== email ? await findUser(normalized) : null);

        // Sempre verificar senha mesmo se usuário não existir (proteção contra timing attacks)
        // Isso previne que atacantes descubram quais emails existem no sistema
        let passwordMatch = false;
        
        if (user) {
            passwordMatch = await bcrypt.compare(password, user.password);
        } else {
            // Comparar com hash fictício para manter tempo de resposta similar
            await bcrypt.compare(password, '$2b$10$dummyhashheretopreventtimingattacks');
        }

        if (!user || !passwordMatch) {
            throw new Error('Email ou senha incorretos');
        }

        // Buscar organização do usuário
        const organization = user.organizationId ? await prismaClient.organization.findUnique({
            where: { id: user.organizationId },
            select: {
                id: true,
                name: true,
                businessType: true,
                disabledAt: true,
                lastAccessAt: true,
            },
        }) : null;

        // Só informa a desativação depois de conferir a senha.
        if (organization?.disabledAt) throw new OrganizationDisabledError();
        if (organization) await recordAccess(organization.id, organization.lastAccessAt);

        const token = generateToken({
            id: user.id,
            email: user.email,
            role: user.role,
            ver: user.sessionVersion,
        });

        return {
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                organizationId: user.organizationId,
                businessType: organization?.businessType ?? 'STANDARD',
            },
            organization: organization ? {
                id: organization.id,
                name: organization.name,
                businessType: organization.businessType,
            } : null,
            token,
        };
    }
}

export { LoginService };

