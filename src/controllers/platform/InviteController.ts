import { InviteService } from '../../services/platform/InviteService';
import { handle } from './handle';

export class InviteController {
    check = handle((req) => new InviteService().check(req.body.token));

    accept = handle(async (req) => {
        await new InviteService().accept(req.body.token, req.body.password);
        return { message: 'Senha criada. Agora é só entrar.' };
    });
}
