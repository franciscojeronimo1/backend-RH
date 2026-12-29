import { prismaClient } from '../../config/prismaClient';
import { canManageUser } from './userAccess';

/** Busca os dois usuários no banco e aplica a regra de acesso. Fora do alcance = "não encontrado". */
export async function findManagedUser(actorId: string, targetId: string) {
    const actor = await prismaClient.user.findUnique({ where: { id: actorId } });
    if (!actor) throw new Error('Usuário não encontrado');

    const target =
        actorId === targetId
            ? actor
            : await prismaClient.user.findFirst({
                  where: { id: targetId, organizationId: actor.organizationId },
              });

    if (!target || !canManageUser(actor, target)) throw new Error('Usuário não encontrado');
    return { actor, target };
}
