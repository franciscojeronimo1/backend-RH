import bcrypt from 'bcrypt';
import { prismaClient } from '../../config/prismaClient';
import { findManagedUser } from './findManagedUser';

interface UpdateUserData {
    name?: string;
    email?: string;
    password?: string;
    role?: 'STAFF' | 'ADMIN';
}

class UpdateUserService {
    async execute(id: string, data: UpdateUserData, currentUserId: string) {
        // Só a própria conta ou STAFF criado por este ADMIN, na mesma empresa
        const { actor, target: existingUser } = await findManagedUser(currentUserId, id);
        const currentUserRole = actor.role;

        if (currentUserRole === 'STAFF') {
            // STAFF não pode mudar seu próprio role
            if (data.role) {
                throw new Error('Você não tem permissão para alterar o role');
            }
        }

        // ADMIN não pode mudar role de outros usuários (apenas via banco ou lógica específica)
        if (currentUserRole === 'ADMIN' && data.role && id !== currentUserId) {

             throw new Error('Não é possível alterar role de outros usuários');
        }

        // Se o email está sendo alterado, verificar se já existe
        if (data.email && data.email !== existingUser.email) {
            const emailExists = await prismaClient.user.findUnique({
                where: { email: data.email },
            });

            if (emailExists) {
                throw new Error('Email já está em uso');
            }
        }

        // Preparar dados para atualização
        const updateData: any = {};

        if (data.name) updateData.name = data.name;
        if (data.email) updateData.email = data.email;
        if (data.role && currentUserRole === 'ADMIN') updateData.role = data.role;

        // Hash da senha se fornecida
        if (data.password) {
            const saltRounds = 10;
            updateData.password = await bcrypt.hash(data.password, saltRounds);
        }

        // Links de recuperação pendentes deixam de valer quando e-mail ou senha mudam
        if ((data.email && data.email !== existingUser.email) || data.password) {
            await prismaClient.passwordResetToken.deleteMany({ where: { userId: id } });
        }

        // Atualizar usuário
        const user = await prismaClient.user.update({
            where: { id },
            data: updateData,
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

        return user;
    }
}

export { UpdateUserService };

