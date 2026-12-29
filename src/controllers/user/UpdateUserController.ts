import { Request, Response } from "express";
import { PasswordChangeError } from "../../services/auth/passwordChange";
import { UpdateUserService } from "../../services/user/UpdateUserService";

class UpdateUserController {
  async handle(req: Request, res: Response) {
    if (!req.user) {
      return res.status(401).json({ error: "Usuário não autenticado" });
    }

    const { id } = req.params;
    const { name, email, password, currentPassword, role } = req.body;
    const updateUserService = new UpdateUserService();
    try {
      const { user, token } = await updateUserService.execute(
        id as unknown as string,
        { name, email, password, currentPassword, role },
        req.user.id
      );
      return res.json({ message: "Usuário atualizado com sucesso", user, token });
    } catch (error) {
      if (error instanceof PasswordChangeError) {
        return res.status(error.status).json({ error: error.message, message: error.message });
      }
      throw error;
    }
  }
}

export { UpdateUserController };
