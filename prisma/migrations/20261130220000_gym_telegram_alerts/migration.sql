-- AlterTable
ALTER TABLE "GymSettings" ADD COLUMN     "telegramChatId" TEXT,
ADD COLUMN     "telegramLinkCode" TEXT,
ADD COLUMN     "telegramLinkCodeExpiresAt" TIMESTAMP(3),
ADD COLUMN     "telegramDigestEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "telegramDigestHour" INTEGER NOT NULL DEFAULT 8,
ADD COLUMN     "telegramAlertPixPaid" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "telegramAlertAccessDenied" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "telegramAlertPlanExpiring" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "telegramAlertAtRisk" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "telegramAlertExpense" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "telegramLastDigestOn" TEXT;
