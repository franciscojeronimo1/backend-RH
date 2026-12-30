import { Router } from 'express';
import { CreateStaffController } from './controllers/user/CreateStaffController';
import { ListUsersController } from './controllers/user/ListUsersController';
import { GetUserByIdController } from './controllers/user/GetUserByIdController';
import { UpdateUserController } from './controllers/user/UpdateUserController';
import { DeleteUserController } from './controllers/user/DeleteUserController';
import { LoginController } from './controllers/auth/LoginController';
import { StartTimeRecordController } from './controllers/timeRecord/StartTimeRecordController';
import { StopTimeRecordController } from './controllers/timeRecord/StopTimeRecordController';
import { ListTimeRecordsController } from './controllers/timeRecord/ListTimeRecordsController';
import { GetSummaryController } from './controllers/timeRecord/GetSummaryController';
import { GetOrganizationController } from './controllers/organization/GetOrganizationController';
import { UpdateOrganizationController } from './controllers/organization/UpdateOrganizationController';
import { CreateProductController } from './controllers/product/CreateProductController';
import { ImportProductsController } from './controllers/product/ImportProductsController';
import { ListProductsController } from './controllers/product/ListProductsController';
import { GetProductByIdController } from './controllers/product/GetProductByIdController';
import { UpdateProductController } from './controllers/product/UpdateProductController';
import { DeleteProductController } from './controllers/product/DeleteProductController';
import { ListCategoriesController } from './controllers/category/ListCategoriesController';
import { CreateCategoryController } from './controllers/category/CreateCategoryController';
import { UpdateCategoryController } from './controllers/category/UpdateCategoryController';
import { DeleteCategoryController } from './controllers/category/DeleteCategoryController';
import { CreateClientController } from './controllers/client/CreateClientController';
import { ListClientsController } from './controllers/client/ListClientsController';
import { GetClientByIdController } from './controllers/client/GetClientByIdController';
import { UpdateClientController } from './controllers/client/UpdateClientController';
import { DeleteClientController } from './controllers/client/DeleteClientController';
import { CreateBookletController } from './controllers/booklet/CreateBookletController';
import { ListBookletsController } from './controllers/booklet/ListBookletsController';
import { GetBookletByIdController } from './controllers/booklet/GetBookletByIdController';
import { DeleteBookletController } from './controllers/booklet/DeleteBookletController';
import { UpdateBookletParcelController } from './controllers/booklet/UpdateBookletParcelController';
import { CreateStockEntryController } from './controllers/stock/CreateStockEntryController';
import { CreateStockEntriesBatchController } from './controllers/stock/CreateStockEntriesBatchController';
import { CreateStockExitController } from './controllers/stock/CreateStockExitController';
import { CreateStockExitsBatchController } from './controllers/stock/CreateStockExitsBatchController';
import { UpdateStockEntryController } from './controllers/stock/UpdateStockEntryController';
import { UpdateStockExitController } from './controllers/stock/UpdateStockExitController';
import { DeleteStockEntryController } from './controllers/stock/DeleteStockEntryController';
import { DeleteStockExitController } from './controllers/stock/DeleteStockExitController';
import { GetStockEntryByIdController } from './controllers/stock/GetStockEntryByIdController';
import { GetStockExitByIdController } from './controllers/stock/GetStockExitByIdController';
import { ListStockEntriesController } from './controllers/stock/ListStockEntriesController';
import { ListStockExitsController } from './controllers/stock/ListStockExitsController';
import { ListStockMovementsController } from './controllers/stock/ListStockMovementsController';
import { StockReportController } from './controllers/stock/StockReportController';
import { HealthController } from './controllers/health/HealthController';
import { GetSubscriptionController } from './controllers/subscription/GetSubscriptionController';
import { TestStripeController } from './controllers/subscription/TestStripeController';
import { CreateCheckoutController } from './controllers/subscription/CreateCheckoutController';
import { CreatePortalSessionController } from './controllers/subscription/CreatePortalSessionController';
import { validateSchema } from './middlewares/validateSchema';
import { asyncHandler } from './middlewares/asyncHandler';
import { authMiddleware } from './middlewares/authMiddleware';
import { tenantMiddleware } from './middlewares/tenantMiddleware';
import { roleMiddleware } from './middlewares/roleMiddleware';
import { premiumMiddleware } from './middlewares/premiumMiddleware';
import { loginLimiter, passwordResetLimiter, inviteLimiter, currentPasswordLimiter } from './middlewares/rateLimiter';
import { PasswordResetController } from './controllers/auth/PasswordResetController';
import { forgotPasswordSchema, resetPasswordSchema } from './schemas/passwordResetSchema';
import { createStaffSchema, updateUserSchema } from './schemas/userSchema';
import { loginSchema } from './schemas/authSchema';
import { createProductSchema, updateProductSchema } from './schemas/productSchema';
import { importProductsSchema } from './schemas/importProductsSchema';
import { createCategorySchema, updateCategorySchema } from './schemas/categorySchema';
import { createClientSchema, updateClientSchema } from './schemas/clientSchema';
import { createBookletSchema, updateBookletParcelSchema } from './schemas/bookletSchema';
import { createStockEntrySchema, createStockEntriesBatchSchema, createStockExitSchema, createStockExitsBatchSchema, updateStockEntrySchema, updateStockExitSchema } from './schemas/stockSchema';
import { billingSettingsSchema, billingMarkSchema, billingUndoSchema, billingExcludeSchema } from './schemas/billingSchema';
import { updateOrganizationSchema } from './schemas/organizationSchema';
import {
    updateGymSettingsSchema,
    createGymMemberSchema,
    updateGymMemberSchema,
    createCheckInSchema,
    createMembershipSchema,
    payPaymentSchema,
    createMembershipPlanSchema,
    updateMembershipPlanSchema,
    importGymMembersSchema,
    accessValidateSchema,
    createAccessDeviceSchema,
    updateAccessDeviceSchema,
    setMemberAccessPasswordSchema,
    upsertMemberCardSchema,
    fingerprintEnrollSchema,
    setCredentialActiveSchema,
    completeEnrollmentSchema,
    createGymExpenseSchema,
    updateGymExpenseSchema,
    updateRecurringExpenseSchema,
    createGymWorkoutSchema,
    updateGymWorkoutSchema,
    createGymWorkoutExerciseSchema,
    updateGymWorkoutExerciseSchema,
} from './schemas/gymSchema';
import {
    gymController,
    gymCronHandler,
    gymTelegramDigestCronHandler,
    gymPixWebhookHandler,
    mercadoPagoCallbackHandler,
    telegramWebhookHandler,
} from './controllers/gym/GymController';
import { gymAccessController } from './controllers/gym/GymAccessController';
import { accessAgentMiddleware } from './middlewares/accessAgentMiddleware';
import { requireGym, requireStandard, blockIfBillingExempt } from './middlewares/businessTypeMiddleware';

import { platformRouter } from './platformRoutes';
import { InviteController } from './controllers/platform/InviteController';
import { acceptInviteSchema, inviteTokenSchema } from './schemas/platformSchema';

const router = Router();

// Health check (sem auth, sem rate limit pesado) - front pode chamar no load do app para aquecer o banco
router.get("/health", asyncHandler(new HealthController().handle));

// Rotas públicas com rate limiting específico
router.post("/auth/login", loginLimiter, validateSchema(loginSchema), asyncHandler(new LoginController().handle));
router.post("/auth/forgot-password", passwordResetLimiter, validateSchema(forgotPasswordSchema), asyncHandler(new PasswordResetController().forgot));
router.post("/auth/reset-password", passwordResetLimiter, validateSchema(resetPasswordSchema), asyncHandler(new PasswordResetController().reset));
// Contas de clientes só são criadas pelo painel do dono da plataforma (/platform)
router.post("/auth/invite/check", inviteLimiter, validateSchema(inviteTokenSchema), new InviteController().check);
router.post("/auth/invite/accept", inviteLimiter, validateSchema(acceptInviteSchema), new InviteController().accept);
router.use("/platform", platformRouter);

// ========== Rotas FREE (conta + área de pagamento) ==========
// Usuários - conta
router.get("/users", authMiddleware, tenantMiddleware, asyncHandler(new ListUsersController().handle));
router.get("/users/:id", authMiddleware, tenantMiddleware, asyncHandler(new GetUserByIdController().handle));
router.put("/users/:id", authMiddleware, tenantMiddleware, validateSchema(updateUserSchema), currentPasswordLimiter, asyncHandler(new UpdateUserController().handle));

// Organização - conta
router.get("/organizations", authMiddleware, tenantMiddleware, asyncHandler(new GetOrganizationController().handle));
router.put("/organizations", authMiddleware, tenantMiddleware, roleMiddleware(['ADMIN']), validateSchema(updateOrganizationSchema), asyncHandler(new UpdateOrganizationController().handle));

// Assinatura - área de pagamento (FREE acessa para ver plano e fazer upgrade)
router.get("/subscription", authMiddleware, tenantMiddleware, asyncHandler(new GetSubscriptionController().handle));
router.get("/subscription/test", authMiddleware, tenantMiddleware, roleMiddleware(['ADMIN']), asyncHandler(new TestStripeController().handle));
router.post("/subscription/checkout", authMiddleware, tenantMiddleware, blockIfBillingExempt, asyncHandler(new CreateCheckoutController().handle));
router.post("/subscription/portal", authMiddleware, tenantMiddleware, blockIfBillingExempt, asyncHandler(new CreatePortalSessionController().handle));

// Clientes (FREE — núcleo ISP; ADMIN e STAFF autenticados)
router.get("/clients", authMiddleware, tenantMiddleware, requireStandard, asyncHandler(new ListClientsController().handle));
router.get("/clients/:id", authMiddleware, tenantMiddleware, requireStandard, asyncHandler(new GetClientByIdController().handle));
router.post("/clients", authMiddleware, tenantMiddleware, requireStandard, validateSchema(createClientSchema), asyncHandler(new CreateClientController().handle));
router.put("/clients/:id", authMiddleware, tenantMiddleware, requireStandard, validateSchema(updateClientSchema), asyncHandler(new UpdateClientController().handle));
router.delete("/clients/:id", authMiddleware, tenantMiddleware, requireStandard, asyncHandler(new DeleteClientController().handle));

// Carnês (FREE — ligado ao cliente ISP)
router.get("/booklets", authMiddleware, tenantMiddleware, requireStandard, asyncHandler(new ListBookletsController().handle));
router.get("/booklets/:id", authMiddleware, tenantMiddleware, requireStandard, asyncHandler(new GetBookletByIdController().handle));
router.post("/booklets", authMiddleware, tenantMiddleware, requireStandard, validateSchema(createBookletSchema), asyncHandler(new CreateBookletController().handle));
router.delete("/booklets/:id", authMiddleware, tenantMiddleware, requireStandard, asyncHandler(new DeleteBookletController().handle));
router.put(
    "/booklets/:id/parcels/:parcelId",
    authMiddleware,
    tenantMiddleware,
    requireStandard,
    validateSchema(updateBookletParcelSchema),
    asyncHandler(new UpdateBookletParcelController().handle)
);

// ========== Academia (somente organizações businessType = GYM) ==========
// Cron externo (serverless): Authorization: Bearer <CRON_SECRET>
router.get("/gym/cron", asyncHandler(gymCronHandler));
router.get("/gym/telegram/digest-cron", asyncHandler(gymTelegramDigestCronHandler));
router.post("/telegram/webhook", asyncHandler(telegramWebhookHandler));
router.post("/gym/pix/webhook", asyncHandler(gymPixWebhookHandler));
router.get("/gym/mercadopago/callback", asyncHandler(mercadoPagoCallbackHandler));
const gymAuth = [authMiddleware, tenantMiddleware, requireGym] as const;
const gymAdmin = [...gymAuth, roleMiddleware(['ADMIN'])] as const;
// Regras automáticas
router.get("/gym/settings", ...gymAuth, gymController.getSettings);
router.put("/gym/settings", ...gymAdmin, validateSchema(updateGymSettingsSchema), gymController.updateSettings);
router.post("/gym/telegram/link", ...gymAdmin, gymController.telegramCreateLink);
router.post("/gym/telegram/unlink", ...gymAdmin, gymController.telegramUnlink);
router.post("/gym/evaluate", ...gymAdmin, gymController.evaluateNow);
router.get("/gym/dashboard", ...gymAuth, gymController.dashboard);
router.get("/gym/actions/today", ...gymAuth, gymController.todayActions);
router.post("/gym/actions/today/dismiss", ...gymAuth, gymController.dismissTodayAction);
router.get("/gym/finance/summary", ...gymAdmin, gymController.financeSummary);
router.get("/gym/finance/payments", ...gymAdmin, gymController.financePayments);
router.get("/gym/finance/expenses", ...gymAdmin, gymController.listExpenses);
router.post("/gym/finance/expenses", ...gymAdmin, validateSchema(createGymExpenseSchema), gymController.createExpense);
router.patch("/gym/finance/expenses/:id", ...gymAdmin, validateSchema(updateGymExpenseSchema), gymController.updateExpense);
router.delete("/gym/finance/expenses/:id", ...gymAdmin, gymController.deleteExpense);
router.get("/gym/finance/recurring-expenses", ...gymAdmin, gymController.listRecurringExpenses);
router.patch("/gym/finance/recurring-expenses/:id", ...gymAdmin, validateSchema(updateRecurringExpenseSchema), gymController.updateRecurringExpense);
router.post("/gym/finance/recurring-expenses/:id/stop", ...gymAdmin, gymController.stopRecurringExpense);
// Alunos
router.get("/gym/members", ...gymAuth, gymController.listMembers);
router.post("/gym/members", ...gymAuth, validateSchema(createGymMemberSchema), gymController.createMember);
router.post("/gym/members/import/preview", ...gymAdmin, validateSchema(importGymMembersSchema), gymController.previewImport);
router.post("/gym/members/import", ...gymAdmin, validateSchema(importGymMembersSchema), gymController.commitImport);
router.get("/gym/members/:id", ...gymAuth, gymController.getMember);
router.patch("/gym/members/:id", ...gymAuth, validateSchema(updateGymMemberSchema), gymController.updateMember);
router.delete("/gym/members/:id", ...gymAdmin, gymController.deleteMember);
router.post("/gym/members/:id/deactivate", ...gymAdmin, gymController.deactivateMember);
router.post("/gym/members/:id/reactivate", ...gymAuth, gymController.reactivateMember);
// Matrículas e pagamentos do aluno
router.get("/gym/members/:id/memberships", ...gymAuth, gymController.listMemberships);
router.post("/gym/members/:id/memberships", ...gymAuth, validateSchema(createMembershipSchema), gymController.createMembership);
router.post("/gym/memberships/:membershipId/cancel", ...gymAdmin, gymController.cancelMembership);
router.get("/gym/members/:id/payments", ...gymAuth, gymController.listMemberPayments);
// Treinos da semana do aluno (admin e funcionário)
router.get("/gym/members/:id/workouts", ...gymAuth, gymController.listWorkouts);
router.post("/gym/members/:id/workouts", ...gymAuth, validateSchema(createGymWorkoutSchema), gymController.createWorkout);
router.get("/gym/members/:id/workouts/pdf", ...gymAuth, gymController.workoutPdf);
router.post("/gym/members/:id/workouts/whatsapp", ...gymAuth, gymController.sendWorkoutWhatsapp);
router.patch("/gym/workouts/:workoutId", ...gymAuth, validateSchema(updateGymWorkoutSchema), gymController.updateWorkout);
router.delete("/gym/workouts/:workoutId", ...gymAuth, gymController.deleteWorkout);
router.post("/gym/workouts/:workoutId/exercises", ...gymAuth, validateSchema(createGymWorkoutExerciseSchema), gymController.createWorkoutExercise);
router.patch("/gym/workout-exercises/:exerciseId", ...gymAuth, validateSchema(updateGymWorkoutExerciseSchema), gymController.updateWorkoutExercise);
router.delete("/gym/workout-exercises/:exerciseId", ...gymAuth, gymController.deleteWorkoutExercise);
router.post("/gym/payments/:paymentId/pay", ...gymAuth, validateSchema(payPaymentSchema), gymController.payPayment);
router.get("/gym/mercadopago", ...gymAdmin, gymController.mercadoPagoStatus);
router.post("/gym/mercadopago/authorize", ...gymAdmin, gymController.mercadoPagoAuthorize);
router.post("/gym/mercadopago/disconnect", ...gymAdmin, gymController.mercadoPagoDisconnect);
// Fila de cobrança pelo WhatsApp
router.get("/gym/billing/queue", ...gymAdmin, gymController.billingQueue);
router.get("/gym/billing/settings", ...gymAdmin, gymController.billingSettings);
router.put("/gym/billing/settings", ...gymAdmin, validateSchema(billingSettingsSchema), gymController.updateBillingSettings);
router.post("/gym/billing/mark", ...gymAdmin, validateSchema(billingMarkSchema), gymController.markBilling);
router.post("/gym/billing/undo", ...gymAdmin, validateSchema(billingUndoSchema), gymController.undoBilling);
router.put("/gym/billing/members/:id", ...gymAdmin, validateSchema(billingExcludeSchema), gymController.excludeBilling);

router.post("/gym/payments/:paymentId/pix", ...gymAdmin, gymController.chargePix);
router.get("/gym/payments/:paymentId/pix", ...gymAdmin, gymController.pixStatus);
router.post("/gym/payments/:paymentId/cancel", ...gymAdmin, gymController.cancelPayment);
// Planos da academia
router.get("/gym/plans", ...gymAuth, gymController.listPlans);
router.post("/gym/plans", ...gymAdmin, validateSchema(createMembershipPlanSchema), gymController.createPlan);
router.put("/gym/plans/:planId", ...gymAdmin, validateSchema(updateMembershipPlanSchema), gymController.updatePlan);
// Presenças (check-in manual / eventos da catraca)
router.post("/gym/checkins", ...gymAuth, validateSchema(createCheckInSchema), gymController.createCheckIn);
router.get("/gym/checkins", ...gymAuth, gymController.listCheckIns);
router.delete("/gym/checkins/:id", ...gymAuth, gymController.deleteCheckIn);
// Avisos
router.get("/gym/notifications", ...gymAuth, gymController.listNotifications);
router.get("/gym/notifications/unread-count", ...gymAuth, gymController.unreadCount);
router.post("/gym/notifications/read-all", ...gymAuth, gymController.markAllNotificationsRead);
router.post("/gym/notifications/:id/read", ...gymAuth, gymController.markNotificationRead);
// Catracas e credenciais (painel)
router.get("/gym/access/devices", ...gymAuth, gymAccessController.listDevices);
router.post("/gym/access/devices", ...gymAdmin, validateSchema(createAccessDeviceSchema), gymAccessController.createDevice);
router.patch("/gym/access/devices/:deviceId", ...gymAdmin, validateSchema(updateAccessDeviceSchema), gymAccessController.updateDevice);
router.post("/gym/access/devices/:deviceId/rotate-token", ...gymAdmin, gymAccessController.rotateDeviceToken);
router.delete("/gym/access/devices/:deviceId", ...gymAdmin, gymAccessController.deleteDevice);
router.get("/gym/access/logs", ...gymAuth, gymAccessController.listAccessLogs);
router.get("/gym/members/:memberId/credentials", ...gymAuth, gymAccessController.listMemberCredentials);
router.post("/gym/members/:memberId/credentials/password/rotate", ...gymAuth, gymAccessController.rotateMemberPassword);
router.put("/gym/members/:memberId/credentials/password", ...gymAuth, validateSchema(setMemberAccessPasswordSchema), gymAccessController.setMemberPassword);
router.post("/gym/members/:memberId/credentials/card", ...gymAuth, validateSchema(upsertMemberCardSchema), gymAccessController.upsertMemberCard);
router.post("/gym/members/:memberId/credentials/fingerprint/enroll", ...gymAuth, validateSchema(fingerprintEnrollSchema), gymAccessController.requestFingerprint);
router.patch("/gym/access/credentials/:credentialId", ...gymAuth, validateSchema(setCredentialActiveSchema), gymAccessController.setCredentialActive);
// Agente local na academia (token do equipamento, não login de usuário)
router.post("/gym/access/validate", accessAgentMiddleware, validateSchema(accessValidateSchema), gymAccessController.validate);
router.get("/gym/access/sync", accessAgentMiddleware, gymAccessController.sync);
router.post("/gym/access/heartbeat", accessAgentMiddleware, gymAccessController.heartbeat);
router.get("/gym/access/enrollments/pending", accessAgentMiddleware, gymAccessController.pendingEnrollments);
router.post("/gym/access/enrollments/:enrollmentId/complete", accessAgentMiddleware, validateSchema(completeEnrollmentSchema), gymAccessController.completeEnrollment);

// ========== Rotas PREMIUM (exigem plano premium) ==========
// Usuários - criar staff e deletar (PREMIUM)
router.post("/users/staff", authMiddleware, tenantMiddleware, premiumMiddleware, roleMiddleware(['ADMIN']), validateSchema(createStaffSchema), asyncHandler(new CreateStaffController().handle));
router.delete("/users/:id", authMiddleware, tenantMiddleware, premiumMiddleware, roleMiddleware(['ADMIN']), asyncHandler(new DeleteUserController().handle));

// Sistema de Ponto (PREMIUM)
router.post("/time-records/start", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new StartTimeRecordController().handle));
router.post("/time-records/stop", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new StopTimeRecordController().handle));
router.get("/time-records", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new ListTimeRecordsController().handle));
router.get("/time-records/summary", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new GetSummaryController().handle));

// Categorias (PREMIUM)
router.get("/categories", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new ListCategoriesController().handle));
router.post("/categories", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(createCategorySchema), asyncHandler(new CreateCategoryController().handle));
router.put("/categories/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(updateCategorySchema), asyncHandler(new UpdateCategoryController().handle));
router.delete("/categories/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new DeleteCategoryController().handle));

// Produtos (PREMIUM)
router.post("/products", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(createProductSchema), asyncHandler(new CreateProductController().handle));
router.post("/products/import", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(importProductsSchema), asyncHandler(new ImportProductsController().handle));
router.get("/products", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new ListProductsController().handle));
router.get("/products/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new GetProductByIdController().handle));
router.put("/products/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(updateProductSchema), asyncHandler(new UpdateProductController().handle));
router.delete("/products/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new DeleteProductController().handle));

// Estoque (PREMIUM)
router.post("/stock/entries", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(createStockEntrySchema), asyncHandler(new CreateStockEntryController().handle));
router.post("/stock/entries/batch", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(createStockEntriesBatchSchema), asyncHandler(new CreateStockEntriesBatchController().handle));
router.put("/stock/entries/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(updateStockEntrySchema), asyncHandler(new UpdateStockEntryController().handle));
router.delete("/stock/entries/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new DeleteStockEntryController().handle));
router.get("/stock/entries", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new ListStockEntriesController().handle));
router.get("/stock/entries/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new GetStockEntryByIdController().handle));
router.post("/stock/exits", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(createStockExitSchema), asyncHandler(new CreateStockExitController().handle));
router.post("/stock/exits/batch", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(createStockExitsBatchSchema), asyncHandler(new CreateStockExitsBatchController().handle));
router.put("/stock/exits/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, validateSchema(updateStockExitSchema), asyncHandler(new UpdateStockExitController().handle));
router.delete("/stock/exits/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new DeleteStockExitController().handle));
router.get("/stock/exits", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new ListStockExitsController().handle));
router.get("/stock/exits/:id", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new GetStockExitByIdController().handle));
router.get("/stock/movements", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(new ListStockMovementsController().handle));

// Relatórios de Estoque (PREMIUM)
const stockReportController = new StockReportController();
router.get("/stock/current", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(stockReportController.getCurrentStock.bind(stockReportController)));
router.get("/stock/low-stock", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(stockReportController.getLowStock.bind(stockReportController)));
router.get("/stock/expiring", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(stockReportController.getExpiring.bind(stockReportController)));
router.get("/stock/daily-usage", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(stockReportController.getDailyUsage.bind(stockReportController)));
router.get("/stock/weekly-usage", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(stockReportController.getWeeklyUsage.bind(stockReportController)));
router.get("/stock/total-value", authMiddleware, tenantMiddleware, requireStandard, premiumMiddleware, asyncHandler(stockReportController.getTotalValue.bind(stockReportController)));

export {router};