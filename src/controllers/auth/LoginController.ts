import { Request, Response } from 'express';
import { LoginService } from '../../services/auth/LoginService';
import { OrganizationDisabledError } from '../../services/organization/organizationAccess';

class LoginController {
    async handle(req: Request, res: Response) {
        const { email, password } = req.body;
        const loginService = new LoginService();
        try {
            const result = await loginService.execute(email, password);
            return res.json({ message: 'Login realizado com sucesso', ...result });
        } catch (error) {
            if (error instanceof OrganizationDisabledError) {
                return res.status(403).json({
                    error: error.message,
                    message: error.message,
                    code: 'ORGANIZATION_DISABLED',
                });
            }
            throw error;
        }
    }
}

export { LoginController };
