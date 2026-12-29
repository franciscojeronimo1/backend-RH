export interface AccessSubject {
    id: string;
    role: string;
    organizationId: string;
    createdById: string | null;
}

/**
 * Quem pode ver ou alterar outro usuário do sistema de clientes.
 * Cada pessoa acessa a própria conta; o ADMIN acessa só os STAFF que criou, na mesma empresa.
 */
export function canManageUser(actor: AccessSubject, target: AccessSubject): boolean {
    if (actor.organizationId !== target.organizationId) return false;
    if (actor.id === target.id) return true;
    return actor.role === 'ADMIN' && target.role === 'STAFF' && target.createdById === actor.id;
}

export function canDeleteUser(actor: AccessSubject, target: AccessSubject): boolean {
    return actor.id !== target.id && canManageUser(actor, target);
}
