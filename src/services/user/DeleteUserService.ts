import { prismaClient } from '../../config/prismaClient';
import { findManagedUser } from './findManagedUser';
import { canDeleteUser } from './userAccess';

class DeleteUserService {
    async execute(id: string, currentUserId: string) {
        // Não permitir que ADMIN delete a si mesmo
        if (id === currentUserId) {
            throw new Error('Você não pode deletar sua própria conta');
        }

        const { actor, target } = await findManagedUser(currentUserId, id);
        if (!canDeleteUser(actor, target)) {
            throw new Error('Usuário não encontrado');
        }

        await prismaClient.user.delete({
            where: { id },
        });

        return { message: 'Usuário deletado com sucesso' };
    }
}

export { DeleteUserService };
