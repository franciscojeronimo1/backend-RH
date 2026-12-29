import { prismaClient } from '../../config/prismaClient';

class ListUsersService {
    async execute(userId: string) {
        const current = await prismaClient.user.findUnique({
            where: { id: userId },
            select: { id: true, role: true, organizationId: true },
        });
        if (!current) {
            throw new Error('Usuário não encontrado');
        }

        // Cada um vê a si mesmo; o ADMIN também vê os STAFF que criou na mesma empresa
        const users = await prismaClient.user.findMany({
            where: {
                organizationId: current.organizationId,
                OR: current.role === 'ADMIN'
                    ? [{ id: current.id }, { createdById: current.id, role: 'STAFF' }]
                    : [{ id: current.id }],
            },
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                createdById: true,
                createdAt: true,
                updatedAt: true,
            },
            orderBy: {
                createdAt: 'desc',
            },
        });

        return users;
    }
}

export { ListUsersService };
