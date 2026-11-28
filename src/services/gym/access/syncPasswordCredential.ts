import { prismaClient } from '../../../config/prismaClient';

/** Mantém MemberCredential PASSWORD alinhada com Member.accessCode (compatível com catraca). */
export async function syncPasswordCredential(organizationId: string, memberId: string, accessCode: string | null) {
    if (!accessCode) return;
    const existing = await prismaClient.memberCredential.findFirst({
        where: { organizationId, memberId, type: 'PASSWORD', active: true },
    });
    if (existing && existing.identifier === accessCode) return;

    await prismaClient.$transaction(async (tx) => {
        await tx.memberCredential.updateMany({
            where: { organizationId, memberId, type: 'PASSWORD' },
            data: { active: false },
        });
        await tx.memberCredential.upsert({
            where: {
                organizationId_type_identifier: { organizationId, type: 'PASSWORD', identifier: accessCode },
            },
            create: { organizationId, memberId, type: 'PASSWORD', identifier: accessCode, active: true },
            update: { memberId, active: true },
        });
    });
}