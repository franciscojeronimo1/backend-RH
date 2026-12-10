import { Request, Response } from 'express';
import { PasswordResetService } from '../../services/auth/PasswordResetService';

const GENERIC_MESSAGE =
    'Se o e-mail estiver cadastrado, enviamos um link para redefinir a senha. Confira também a caixa de spam.';

class PasswordResetController {
    /** POST /auth/forgot-password: resposta sempre igual, para não revelar quais e-mails existem. */
    async forgot(req: Request, res: Response) {
        const { email } = req.body;
        try {
            await new PasswordResetService().requestReset(email);
        } catch (error) {
            console.error('[password-reset] Falha ao processar pedido:', error instanceof Error ? error.message : error);
        }
        return res.json({ message: GENERIC_MESSAGE });
    }

    /** POST /auth/reset-password: troca a senha com o token recebido por e-mail. */
    async reset(req: Request, res: Response) {
        const { token, password } = req.body;
        try {
            await new PasswordResetService().resetPassword(token, password);
        } catch (error) {
            return res.status(400).json({
                error: 'Link inválido',
                message: error instanceof Error ? error.message : 'Link inválido ou expirado.',
            });
        }
        return res.json({ message: 'Senha redefinida com sucesso. Faça login com a nova senha.' });
    }
}

export { PasswordResetController };
