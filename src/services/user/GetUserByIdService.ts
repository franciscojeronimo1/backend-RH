import { prismaClient } from '../../config/prismaClient';
import { findManagedUser } from './findManagedUser';

class GetUserByIdService {
    async execute(id: string, currentUserId: string) {
        await findManagedUser(currentUserId, id);

        const user = await prismaClient.user.findUnique({
            where: { id },
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                createdById: true,
                createdAt: true,
                updatedAt: true,
            },
        });

        if (!user) {
            throw new Error('Usuário não encontrado');
        }

        return user;
    }
}

export { GetUserByIdService };
