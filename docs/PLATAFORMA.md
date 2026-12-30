# Painel do dono da plataforma

Endereço: `https://gestaocgs.com/plataforma`. Serve para criar clientes, acompanhar e reenviar convites e ver o histórico.

## Primeiro acesso
1. Publique o backend (o build aplica a migração `20261229140000_platform_admin`) e o frontend.
2. Na pasta do backend, com `DATABASE_URL` apontando para o banco de produção:
   ```
   npm run platform:admin -- --email seu-email@exemplo.com --name "Seu Nome"
   ```
3. Abra o link gerado (vale 1 hora, uso único), crie uma senha de 12+ caracteres e conecte um app autenticador.

Use um e-mail só para o painel. A conta fica na tabela `PlatformAdmin`, separada dos usuários dos clientes,
e nenhuma rota da API cria ou promove alguém a dono.

## Perdeu a senha ou o celular
```
npm run platform:admin -- --email seu-email@exemplo.com --reset
```
Isso invalida na hora a senha, o autenticador e as sessões antigas.

Para desativar sem apagar: `UPDATE "PlatformAdmin" SET active = false WHERE email = '...';`

## Segurança
- Rotas `/platform/*` com middleware próprio; a conta é conferida no banco em toda requisição.
- Sessão de 2 horas, assinada com chave diferente da usada pelos clientes. Sair encerra todas as sessões.
- 2FA obrigatório (TOTP). Cada código vale uma vez. O segredo fica criptografado no banco.
- 5 tentativas erradas bloqueiam a conta por 15 minutos (controle no banco, funciona em serverless).
- `PLATFORM_SECRET` é opcional; sem ele as chaves derivam de `JWT_SECRET`. Se esse valor mudar, rode `--reset`.
- Como o segredo 2FA depende do ambiente, ative o acesso no mesmo ambiente em que vai usar.

## Clientes
- `POST /users` e `POST /organizations` foram removidos.
- Empresa, assinatura, responsável e convite são criados numa única transação.
- O convite vale 72 horas e só o hash fica no banco. Se o e-mail falhar, o cliente continua criado e dá para reenviar.
- O envio usa `RESEND_API_KEY`, `RESEND_FROM` e `FRONTEND_URL`.
- Academias usam cobrança manual, porque o painel delas não tem tela de pagamento.

## Desativar e excluir
- Desativar (`Organization.disabledAt`) preserva os dados, derruba as sessões e bloqueia login, convite,
  catracas e rotinas automáticas. Não cancela assinatura no Stripe. Webhooks de pagamento continuam sendo gravados.
- Excluir exige cliente desativado, nome da empresa, código novo do autenticador e nenhuma assinatura no Stripe.
  A exclusão apaga todos os dados da empresa e fica no histórico.
- `Organization.lastAccessAt` é gravado no máximo uma vez por hora.
- `GET /platform/clients?page=1&search=&status=active|disabled` devolve 20 clientes por página.

## Isolamento entre empresas
- Cada usuário acessa a própria conta. O ADMIN acessa apenas os STAFF que criou na mesma empresa.
- O papel (`role`) é lido do banco a cada requisição pelo `tenantMiddleware`.
- Trocar a senha (edição, recuperação ou convite) passa por `passwordChangeData`, que aumenta
  `User.sessionVersion` e encerra as sessões abertas.
- Para trocar a própria senha em `PUT /users/:id`, envie `currentPassword`. A resposta traz um `token` novo
  para o aparelho atual. Trocar o próprio e-mail também exige `currentPassword`. O ADMIN não precisa da senha atual ao redefinir a de um colaborador.
- Só ADMIN altera os dados da empresa (`PUT /organizations`).
