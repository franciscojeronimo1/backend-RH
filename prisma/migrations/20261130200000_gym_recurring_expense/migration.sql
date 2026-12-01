-- CreateTable
CREATE TABLE "GymRecurringExpense" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "description" TEXT NOT NULL,
    "category" "GymExpenseCategory" NOT NULL DEFAULT 'OTHER',
    "dayOfMonth" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GymRecurringExpense_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "GymExpense" ADD COLUMN "recurringExpenseId" TEXT;

-- CreateIndex
CREATE INDEX "GymRecurringExpense_organizationId_active_idx" ON "GymRecurringExpense"("organizationId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "GymExpense_organizationId_recurringExpenseId_paidOn_key" ON "GymExpense"("organizationId", "recurringExpenseId", "paidOn");

-- AddForeignKey
ALTER TABLE "GymRecurringExpense" ADD CONSTRAINT "GymRecurringExpense_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GymRecurringExpense" ADD CONSTRAINT "GymRecurringExpense_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GymExpense" ADD CONSTRAINT "GymExpense_recurringExpenseId_fkey" FOREIGN KEY ("recurringExpenseId") REFERENCES "GymRecurringExpense"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "GymRecurringExpenseSkip" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "recurringExpenseId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GymRecurringExpenseSkip_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GymRecurringExpenseSkip_recurringExpenseId_month_key" ON "GymRecurringExpenseSkip"("recurringExpenseId", "month");

-- CreateIndex
CREATE INDEX "GymRecurringExpenseSkip_organizationId_month_idx" ON "GymRecurringExpenseSkip"("organizationId", "month");

-- AddForeignKey
ALTER TABLE "GymRecurringExpenseSkip" ADD CONSTRAINT "GymRecurringExpenseSkip_recurringExpenseId_fkey" FOREIGN KEY ("recurringExpenseId") REFERENCES "GymRecurringExpense"("id") ON DELETE CASCADE ON UPDATE CASCADE;