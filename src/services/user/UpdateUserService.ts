import bcrypt from 'bcrypt';
import { prismaClient } from '../../config/prismaClient';
import { generateToken } from '../../utils/generateToken';
import { PasswordChangeError, passwordChangeData } from '../auth/passwordChange';
import { findManagedUser } from './findManagedUser';

interface UpdateUserData {
    name?: string;
    email?: string;
    password?: string;
    currentPassword?: string;
    role?: 'STAFF' | 'ADMIN';
}

class UpdateUserService {
    async execute(id: string, data: UpdateUserData, currentUserId: string) {
        // Só a própria conta ou STAFF criado por este ADMIN, na mesma empresa
        const { actor, target: existingUser } = await findManagedUser(currentUserId, id);
        const currentUserRole = actor.role;
        const changingOwnPassword = Boolean(data.password) && id === currentUserId;
        const changingOwnEmail = id === currentUserId && Boolean(data.email) && data.email !== existingUser.email;
        const needsReauth = changingOwnPassword || changingOwnEmail;

        // Quem troca a própria senha ou o próprio e-mail precisa provar que sabe a senha atual.
        // O ADMIN que altera os dados de um colaborador fica dispensado.
        if (needsReauth) {
            if (!data.currentPassword) {
                throw new PasswordChangeError(
                    changingOwnPassword
                        ? 'Informe a senha atual para trocar a senha.'
                        : 'Informe a senha atual para trocar o e-mail.'
                );
            }
            if (!(await bcrypt.compare(data.currentPassword, existingUser.password))) {
                throw new PasswordChangeError('Senha atual incorreta.');
            }
        }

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

        // Troca a senha e encerra as sessões abertas deste usuário
        if (data.password) {
            Object.assign(updateData, await passwordChangeData(data.password));
        }

        // Links de recuperação pendentes deixam de valer quando e-mail ou senha mudam
        if ((data.email && data.email !== existingUser.email) || data.password) {
            await prismaClient.passwordResetToken.deleteMany({ where: { userId: id } });
        }

        // Atualizar usuário
        const { sessionVersion, ...user } = await prismaClient.user.update({
            // Se a senha mudou em outro lugar enquanto esta era conferida, não sobrescreve
            where: needsReauth ? { id, sessionVersion: existingUser.sessionVersion } : { id },
            data: updateData,
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                createdById: true,
                createdAt: true,
                updatedAt: true,
                sessionVersion: true,
            },
        }).catch((error: { code?: string }) => {
            if (needsReauth && error?.code === 'P2025') {
                throw new PasswordChangeError('Sua senha acabou de ser alterada. Faça login novamente.', 409);
            }
            throw error;
        });

        // Mantém conectado só o aparelho que fez a troca
        const token = changingOwnPassword
            ? generateToken({ id: user.id, email: user.email, role: user.role, ver: sessionVersion })
            : undefined;

        return { user, token };
    }
}

export { UpdateUserService };

