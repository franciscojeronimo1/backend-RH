export type PlatformAction =
    | 'ADMIN_SETUP_LINK'
    | 'ADMIN_ACTIVATED'
    | 'LOGIN'
    | 'LOGIN_LOCKED'
    | 'LOGOUT'
    | 'CLIENT_CREATED'
    | 'INVITE_RESENT'
    | 'INVITE_EMAIL_FAILED'
    | 'INVITE_ACCEPTED'
    | 'CLIENT_DISABLED'
    | 'CLIENT_ENABLED'
    | 'CLIENT_DELETED';

export interface PlatformActor {
    id: string;
    email: string;
}

export function auditData(
    actor: PlatformActor,
    action: PlatformAction,
    extra: { organizationId?: string; organizationName?: string; detail?: string } = {}
) {
    return { adminId: actor.id, adminEmail: actor.email, action, ...extra };
}
